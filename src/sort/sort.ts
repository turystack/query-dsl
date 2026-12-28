import z from 'zod'

import { pushIssue } from '@/shared/issue.js'
import { registerParameter } from '@/shared/registry.js'
import { exceedsMaxLength } from '@/shared/text.js'

export type SortDirection = 'asc' | 'desc'

export type SortTerm<F extends string> = {
	direction: SortDirection
	field: F
}

/**
 * Ordered sort terms, most significant first. The database layer appends
 * the primary key as the final tie-breaker; the lib never does.
 */
export type Sort<F extends string> = SortTerm<F>[]

type SortSchemaOptions<F extends string> = {
	/** Order applied when `sort` is absent. Defaults to none. */
	default?: readonly SortTerm<F>[]
	/** Most terms one request may carry. Defaults to 3. */
	max?: number
}

const defaultMaxTerms = 3

/**
 * Query schema for the JSON:API `sort` parameter: comma-separated fields, `-`
 * for descending (`?sort=-created_at,name`), constrained to an allow-list.
 * Repeated terms are deduplicated; the same field in both directions is
 * rejected. The input is capped at twice the longest canonical value (every
 * field, descending), room for spaces and repeats; past it is `sort_too_long`.
 *
 * @example
 * const OrderSortSchema = SortSchema(['created_at', 'total'], {
 *   default: [{ direction: 'desc', field: 'created_at' }],
 * })
 * OrderSortSchema.parse('-total,created_at')
 * // [{ direction: 'desc', field: 'total' }, { direction: 'asc', field: 'created_at' }]
 */
export const SortSchema = <const F extends string>(
	fields: readonly [
		F,
		...F[],
	],
	options?: SortSchemaOptions<F>,
) => {
	const allowed = new Set<string>(fields)
	const max = options?.max ?? defaultMaxTerms
	const fallback = options?.default ?? []
	const maxLength = 2 * fields.map((field) => `-${field}`).join(',').length
	const example = sortToQuery(
		fallback.length > 0
			? fallback
			: [
					{
						direction: 'desc',
						field: fields[0],
					},
				],
	)

	return registerParameter(
		z
			.string()
			.optional()
			.transform((value, context): Sort<F> => {
				if (value !== undefined) {
					const isTooLong = exceedsMaxLength(context, value.trim(), {
						code: 'sort_too_long',
						max: maxLength,
					})

					if (isTooLong) {
						return z.NEVER
					}
				}

				const terms = (value ?? '')
					.split(',')
					.map((term) => term.trim())
					.filter((term) => term.length > 0)

				if (terms.length === 0) {
					return fallback.map((term) => ({
						...term,
					}))
				}

				const result: Sort<F> = []

				for (const term of terms) {
					const isDescending = term.startsWith('-')
					const direction = isDescending ? 'desc' : 'asc'
					const field = direction === 'desc' ? term.slice(1) : term

					const isAllowedField = allowed.has(field)

					if (!isAllowedField) {
						pushIssue(context, field, {
							allowed: fields,
							code: 'sort_invalid_field',
						})
						return z.NEVER
					}

					const existing = result.find((current) => current.field === field)

					if (existing && existing.direction !== direction) {
						pushIssue(context, field, {
							code: 'sort_conflicting_direction',
						})
						return z.NEVER
					}

					if (!existing) {
						result.push({
							direction,
							field: field as F,
						})
					}
				}

				if (result.length > max) {
					pushIssue(context, result.length, {
						code: 'sort_too_many_fields',
						max,
					})
					return z.NEVER
				}

				return result
			})
			.meta({
				description: `Comma-separated fields, - for descending (at most ${max}). Allowed: ${fields.join(', ')}.`,
				example,
			}),
		(sort) => {
			const query = sortToQuery(sort)
			const fallbackQuery = sortToQuery(fallback)

			return query === fallbackQuery ? undefined : query
		},
	)
}

/**
 * Serializes sort terms back into the `sort` parameter.
 *
 * @example
 * sortToQuery([{ direction: 'desc', field: 'created_at' }]) // '-created_at'
 */
export const sortToQuery = <F extends string>(
	sort: readonly SortTerm<F>[] | undefined,
): string | undefined => {
	if (!sort || sort.length === 0) {
		return undefined
	}

	return sort
		.map((term) => `${term.direction === 'desc' ? '-' : ''}${term.field}`)
		.join(',')
}
