import z from 'zod'

import { getQueryCodec } from '@/shared/registry.js'

/**
 * The parameters of one list endpoint, keyed by output name. Single-parameter
 * schemas read the parameter of their key (`status`, `created_at`, `sort`);
 * group schemas (`SearchSchema`, the pagination schemas) read their own
 * parameters (`search`/`search_in`, `page`/`limit`/…) and land under their key.
 */
export type QueryShape = Record<string, z.ZodType>

export type QueryValue<S extends QueryShape> = {
	[K in keyof S]: z.output<S[K]>
}

export type SearchParametersInit =
	| Record<string, string | readonly string[] | undefined>
	| string
	| URLSearchParams

/**
 * Whether `schema` wraps a lib group schema. A wrapped group is a new
 * instance the registry does not know, and read as one parameter it would
 * silently drop `page`/`limit`/`search`.
 */
const wrapsGroup = (schema: z.ZodType) => {
	let current: z.ZodType | undefined = schema

	while (current) {
		const definition = current._zod.def as {
			in?: z.ZodType
			innerType?: z.ZodType
		}
		current = definition.innerType ?? definition.in

		if (!current) {
			break
		}

		const codec = getQueryCodec(current)

		if (codec?.kind === 'group') {
			return true
		}
	}

	return false
}

/**
 * Builds the request query schema of a list endpoint from a shape: the
 * input is the flat parameter record (`?status=…&page=2`), the output nests each
 * group under its key so the use-case passes `query.pagination` and
 * `query.search` through untouched.
 *
 * @example
 * const OrderQuerySchema = QuerySchema({
 *   status: ListSchema(['pending', 'paid', 'cancelled']),
 *   amount: MoneyRangeSchema,
 *   created_at: DateRangeSchema,
 *   tz: TimezoneSchema,
 *   search: SearchSchema({ fields: ['number', 'customer_email'] }),
 *   sort: SortSchema(['created_at', 'amount'], {
 *     default: [{ direction: 'desc', field: 'created_at' }],
 *   }),
 *   pagination: PaginationSchema({ maxLimit: 50 }),
 * })
 */
export const QuerySchema = <S extends QueryShape>(shape: S) => {
	const parameters: Record<string, z.ZodType> = {}
	const singles: string[] = []
	const groups: [
		string,
		z.ZodType,
		string[],
	][] = []

	const claim = (parameter: string, schema: z.ZodType) => {
		if (parameter in parameters) {
			throw new Error(`QuerySchema: parameter "${parameter}" is declared twice`)
		}
		parameters[parameter] = schema
	}

	for (const [key, schema] of Object.entries(shape)) {
		const codec = getQueryCodec(schema)

		if (codec?.kind === 'group') {
			for (const [parameter, parameterSchema] of Object.entries(
				codec.parameters.shape,
			)) {
				claim(parameter, parameterSchema as z.ZodType)
			}
			groups.push([
				key,
				schema,
				Object.keys(codec.parameters.shape),
			])
		} else {
			const isWrappedGroup = wrapsGroup(schema)

			if (isWrappedGroup) {
				throw new Error(
					`QuerySchema: "${key}" wraps a group schema (.optional(), .default()…); pass the schema the lib returned`,
				)
			}
			claim(key, schema)
			singles.push(key)
		}
	}

	return z.object(parameters).transform((value, context) => {
		const result: Record<string, unknown> = {}

		for (const key of singles) {
			result[key] = value[key]
		}

		for (const [key, schema, keys] of groups) {
			const picked = Object.fromEntries(
				keys.map((parameter) => [
					parameter,
					value[parameter],
				]),
			)
			const parsed = schema.safeParse(picked)

			if (!parsed.success) {
				for (const issue of parsed.error.issues) {
					context.issues.push({
						...issue,
						input: picked,
					} as z.core.$ZodRawIssue)
				}
				return z.NEVER
			}

			result[key] = parsed.data
		}

		return result as QueryValue<S>
	})
}

const compiled = new WeakMap<QueryShape, ReturnType<typeof QuerySchema>>()

const compile = <S extends QueryShape>(shape: S) => {
	let schema = compiled.get(shape)

	if (!schema) {
		schema = QuerySchema(shape)
		compiled.set(shape, schema)
	}

	return schema as ReturnType<typeof QuerySchema<S>>
}

const serializePlain = (key: string, value: unknown) => {
	if (value === undefined || value === null) {
		return undefined
	}
	if (value instanceof Date) {
		return value.toISOString()
	}
	if (
		typeof value === 'string' ||
		typeof value === 'number' ||
		typeof value === 'boolean' ||
		typeof value === 'bigint'
	) {
		return String(value)
	}

	throw new Error(
		`toSearchParameters: "${key}" holds a structured value but is not a query-dsl schema`,
	)
}

/**
 * Writes a parsed query back to URL parameters, in shape order, omitting absent
 * values and defaults (page 1, the default limit, the default sort, UTC), so
 * `fromSearchParameters(shape, toSearchParameters(shape, value))` deep-equals
 * `value`. Plain Zod fields of primitives are written with `String()`; they
 * round-trip only when their parse inverts it (`z.string()`, `z.uuid()`,
 * `z.enum()` do; `z.coerce.boolean()` reads `'false'` as `true`).
 *
 * @example
 * toSearchParameters(shape, { status: { operator: 'not_in', values: ['cancelled'] } }).toString()
 * // 'status=%21cancelled'
 */
export const toSearchParameters = <S extends QueryShape>(
	shape: S,
	value: Partial<QueryValue<S>>,
): URLSearchParams => {
	const searchParameters = new URLSearchParams()

	for (const [key, schema] of Object.entries(shape)) {
		const fieldValue = value[key]
		const codec = getQueryCodec(schema)

		if (codec?.kind === 'group') {
			if (fieldValue === undefined) {
				continue
			}

			const serialize = codec.serialize as (
				value: unknown,
			) => Record<string, string | undefined>

			for (const [parameter, wire] of Object.entries(serialize(fieldValue))) {
				if (wire) {
					searchParameters.set(parameter, wire)
				}
			}
			continue
		}

		const wire = codec
			? (codec.serialize as (value: unknown) => string | undefined)(fieldValue)
			: serializePlain(key, fieldValue)

		if (wire) {
			searchParameters.set(key, wire)
		}
	}

	return searchParameters
}

const toRecord = (init: SearchParametersInit) => {
	if (typeof init !== 'string' && !(init instanceof URLSearchParams)) {
		return init
	}

	const record: Record<string, string | string[]> = {}

	new URLSearchParams(init).forEach((value, key) => {
		const current = record[key]
		const isRepeated = Array.isArray(current)
		const previous = isRepeated
			? current
			: [
					current,
				]

		record[key] =
			current === undefined
				? value
				: [
						...previous,
						value,
					]
	})

	return record
}

/**
 * Parses URL parameters with the shape's schemas — the same rules the API
 * applies. A parameter repeated in the URL reaches its schema as an array and
 * is rejected, as on the server. Throws `ZodError` on invalid input; use
 * `QuerySchema(shape).safeParse` for a result object.
 *
 * @example
 * fromSearchParameters(shape, '?status=!cancelled&page=2')
 * // { status: { operator: 'not_in', values: ['cancelled'] }, pagination: { mode: 'page', page: 2, limit: 10 }, … }
 */
export const fromSearchParameters = <S extends QueryShape>(
	shape: S,
	searchParameters: SearchParametersInit,
): QueryValue<S> =>
	compile(shape).parse(toRecord(searchParameters)) as QueryValue<S>
