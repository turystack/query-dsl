import z from 'zod'

import { pushIssue } from '@/shared/issue.js'
import { registerGroup } from '@/shared/registry.js'

export const searchModes = [
	'contains',
	'starts_with',
	'exact',
] as const

export type SearchMode = (typeof searchModes)[number]

/**
 * Output of `SearchSchema`. `term` is trimmed and never empty; `fields` is
 * the `search_in` field, or every declared field. The term is raw text: the
 * database layer escapes `%`/`_` before building a `LIKE`.
 */
export type Search<F extends string> = {
	fields: F[]
	mode: SearchMode
	term: string
}

type SearchSchemaOptions<F extends string> = {
	/** Columns (API names) the term is matched against. */
	fields: readonly [
		F,
		...F[],
	]
	/** Longest accepted `search`, after trimming. Defaults to 100. */
	maxLength?: number
	/** Modes this endpoint allows. Defaults to all three. */
	modes?: readonly SearchMode[]
}

const defaultMaxLength = 100

/**
 * Creates the `search` + `search_in` query parameters of a list endpoint:
 * - `ana` → contains, `ana*` → starts with, `=ana` → exact;
 * - `search_in=email` narrows the match to one declared field.
 *
 * The value is trimmed; blank means no search. Over `maxLength`, a mode the
 * endpoint does not allow, or an undeclared field is rejected.
 *
 * @example
 * const CustomerSearchSchema = SearchSchema({ fields: ['name', 'email'] })
 * CustomerSearchSchema.parse({ search: 'ana*', search_in: 'email' })
 * // { fields: ['email'], mode: 'starts_with', term: 'ana' }
 */
export const SearchSchema = <const F extends string>(
	options: SearchSchemaOptions<F>,
) => {
	const { fields } = options
	const maxLength = options.maxLength ?? defaultMaxLength
	const modes = options.modes ?? searchModes

	const parameterSchema = z.object({
		search: z
			.string()
			.optional()
			.meta({
				description: `Search ${fields.join(', ')}: "ana" contains, "ana*" starts with, "=ana" exact (at most ${maxLength} characters).`,
				example: 'ana',
			}),
		search_in: z
			.string()
			.optional()
			.meta({
				description: `Restricts search to one field: ${fields.join(', ')}.`,
				example: fields[0],
			}),
	})

	const schema = parameterSchema.transform(
		(value, context): Search<F> | undefined => {
			const field = value.search_in?.trim()

			let isUnknownField = false

			if (field) {
				const isDeclaredField = (fields as readonly string[]).includes(field)

				isUnknownField = !isDeclaredField
			}

			if (isUnknownField) {
				pushIssue(
					context,
					field,
					{
						allowed: fields,
						code: 'search_invalid_field',
					},
					[
						'search_in',
					],
				)
				return z.NEVER
			}

			const raw = value.search?.trim()

			if (!raw) {
				return undefined
			}

			if (raw.length > maxLength) {
				pushIssue(
					context,
					raw.length,
					{
						code: 'search_too_long',
						max: maxLength,
					},
					[
						'search',
					],
				)
				return z.NEVER
			}

			const { mode, term } = splitSearch(raw)

			if (!term) {
				pushIssue(
					context,
					raw,
					{
						code: 'search_empty_term',
					},
					[
						'search',
					],
				)
				return z.NEVER
			}

			const isAllowedMode = modes.includes(mode)

			if (!isAllowedMode) {
				pushIssue(
					context,
					mode,
					{
						allowed: modes,
						code: 'search_mode_not_allowed',
					},
					[
						'search',
					],
				)
				return z.NEVER
			}

			return {
				fields: field
					? [
							field as F,
						]
					: [
							...fields,
						],
				mode,
				term,
			}
		},
	)

	return registerGroup(schema, parameterSchema, (search) =>
		searchToQuery(search, fields),
	)
}

const splitSearch = (raw: string): Omit<Search<string>, 'fields'> => {
	const isExact = raw.startsWith('=')

	if (isExact) {
		return {
			mode: 'exact',
			term: raw.slice(1).trim(),
		}
	}
	const isPrefix = raw.endsWith('*')

	if (isPrefix) {
		return {
			mode: 'starts_with',
			term: raw.slice(0, -1).trim(),
		}
	}

	return {
		mode: 'contains',
		term: raw,
	}
}

/**
 * Serializes a `Search` back into its two parameters. `search_in` is written
 * only when the search is narrowed to a single field of several declared.
 *
 * @example
 * searchToQuery({ fields: ['email'], mode: 'exact', term: 'ana' }, ['name', 'email'])
 * // { search: '=ana', search_in: 'email' }
 */
export const searchToQuery = <F extends string>(
	search:
		| (Omit<Search<F>, 'fields'> & {
				fields: readonly F[]
		  })
		| undefined,
	declaredFields: readonly F[],
): {
	search?: string
	search_in?: string
} => {
	if (!search) {
		return {}
	}

	const term =
		search.mode === 'exact'
			? `=${search.term}`
			: search.mode === 'starts_with'
				? `${search.term}*`
				: search.term

	return {
		search: term,
		search_in:
			search.fields.length === 1 && declaredFields.length > 1
				? search.fields[0]
				: undefined,
	}
}
