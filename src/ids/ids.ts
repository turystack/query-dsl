import {
	assertIdPrefix,
	ID_BODY_LENGTH,
	idPattern,
	idPrefixOf,
	isId,
	type PrefixedId,
} from '@turystack/fields/id'
import z from 'zod'

import { type List, listToQuery } from '@/list/list.js'
import { pushIssue } from '@/shared/issue.js'
import { parseListQuery } from '@/shared/list-query.js'
import { registerParameter } from '@/shared/registry.js'
import { exceedsMaxLength } from '@/shared/text.js'

type IdsSchemaOptions<P extends string> = {
	/** Most ids one request may carry. Defaults to 100. */
	max?: number
	/**
	 * The prefix of the table the ids belong to (`'org'`): only its ids are
	 * accepted, and the output is typed `PrefixedId<prefix>`. Without it, a
	 * well-formed id of any table is.
	 */
	prefix?: P
}

const defaultMaxIds = 100

/** The longest prefix a table id has (`ID_PREFIX_PATTERN`: 2 to 4 letters). */
const longestPrefix = 4

/** One id, unanchored: of the prefix given, or of any table. */
const idItemPattern = (prefix: string | undefined) =>
	prefix === undefined
		? `[a-z]{2,${longestPrefix}}_[0-9A-Za-z]{${ID_BODY_LENGTH}}`
		: idPattern(prefix).slice(1, -1)

/**
 * A list of table ids — same shape as `List`, so the database translates both
 * alike. Typed `PrefixedId<prefix>` when the schema names its prefix, `string`
 * when it accepts any table's.
 */
export type Ids<P extends string = string> = List<
	string extends P ? string : PrefixedId<P>
>

/**
 * Creates a Zod schema for a comma-separated list of table ids
 * (`ids=org_…,org_…`), its exclusion (`!org_…`) or a presence word. An id is
 * the prefixed id `@turystack/fields/id` makes (`<prefix>_<24 base62>`) and
 * is case-sensitive: it is kept as sent, never lowercased. With `prefix`, an
 * id of another table is `ids_wrong_prefix` (`expected` is the prefix asked
 * for) — the caller mixed up two filters, a different mistake from a garbled
 * value (`ids_invalid_value`). There is no allow-list, so the count is
 * capped instead; the input is capped at twice the longest canonical value
 * (`!` plus `max` ids), room for spaces and repeats; past it is
 * `ids_too_long`.
 *
 * The published JSON Schema carries the canonical value as a `pattern`
 * (`^(?:empty|present|!?<id>(?:,<id>)*)$`): spaces and repeated commas are
 * leniency on input, not contract.
 *
 * @example
 * const AssigneeSchema = IdsSchema({ max: 50, prefix: 'usr' })
 * AssigneeSchema.parse('usr_0LmB…,usr_0LmC…') // { operator: 'in', values: ['usr_0LmB…', 'usr_0LmC…'] }
 * AssigneeSchema.parse('org_0LmB…')           // ids_wrong_prefix, expected 'usr'
 * AssigneeSchema.parse('empty')               // { operator: 'empty' } — "no assignee"
 */
export const IdsSchema = <P extends string = string>(
	options?: IdsSchemaOptions<P>,
) => {
	const max = options?.max ?? defaultMaxIds
	const prefix = options?.prefix

	if (prefix !== undefined) {
		assertIdPrefix(prefix)
	}

	const idLength = (prefix?.length ?? longestPrefix) + 1 + ID_BODY_LENGTH
	const maxLength = 2 * (1 + max * (idLength + 1))
	const item = idItemPattern(prefix)
	const example = [
		'00VdDB0dsU6VR8YL7XH7stf4',
		'0LmC4yR0b8Le3Qr9SuA2wZx5',
	]
		.map((body) => `${prefix ?? 'org'}_${body}`)
		.join(',')

	return registerParameter(
		z
			.string()
			.optional()
			.transform((value, context): Ids<P> | undefined => {
				if (value !== undefined) {
					const isTooLong = exceedsMaxLength(context, value.trim(), {
						code: 'ids_too_long',
						max: maxLength,
					})

					if (isTooLong) {
						return z.NEVER
					}
				}

				const parsed = parseListQuery(value, [
					'!',
				])

				if (parsed?.operator !== 'items') {
					return parsed
				}

				const invalid = parsed.items.filter(
					(candidate) => idPrefixOf(candidate) === undefined,
				)
				if (invalid.length > 0) {
					pushIssue(context, invalid, {
						code: 'ids_invalid_value',
					})
					return z.NEVER
				}

				const ids = parsed.items.filter((candidate) => isId(candidate, prefix))
				if (ids.length < parsed.items.length) {
					pushIssue(
						context,
						parsed.items.filter((candidate) => !isId(candidate, prefix)),
						{
							code: 'ids_wrong_prefix',
							expected: prefix,
						},
					)
					return z.NEVER
				}

				if (ids.length > max) {
					pushIssue(context, ids.length, {
						code: 'ids_too_many',
						max,
					})
					return z.NEVER
				}

				// Every item passed `isId(item, prefix)`: each is `PrefixedId<P>`.
				return {
					operator: parsed.prefix === '!' ? 'not_in' : 'in',
					values: ids as Extract<
						Ids<P>,
						{
							values: unknown
						}
					>['values'],
				}
			})
			.meta({
				description:
					prefix === undefined
						? `Comma-separated table ids (\`<prefix>_\` and ${ID_BODY_LENGTH} base62 characters; at most ${max}); prefix with ! to exclude, or send empty / present.`
						: `Comma-separated \`${prefix}_\` ids (${ID_BODY_LENGTH} base62 characters after the prefix; at most ${max}); prefix with ! to exclude, or send empty / present.`,
				example,
				pattern: `^(?:empty|present|!?${item}(?:,${item})*)$`,
			}),
		(ids) => listToQuery(ids),
	)
}
