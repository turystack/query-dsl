import z from 'zod'

import { pushIssue } from '@/shared/issue.js'
import {
	assertListValues,
	isAmbiguousListItem,
	parseListQuery,
} from '@/shared/list-query.js'
import type { Presence } from '@/shared/presence.js'
import { registerParameter } from '@/shared/registry.js'
import { exceedsMaxLength } from '@/shared/text.js'

/**
 * Output of `ListSchema` and `IdsSchema`: include (`in`), exclude (`not_in`)
 * or test presence. `values` is never empty and holds no duplicates.
 */
export type List<T extends string> =
	| {
			operator: 'in'
			values: T[]
	  }
	| {
			operator: 'not_in'
			values: T[]
	  }
	| Presence

const listPrefixes = [
	'!',
]

/**
 * Creates a Zod schema that parses a comma-separated allow-listed value
 * (`active,inactive`), its exclusion (`!cancelled,refunded`), or a presence
 * word (`empty`, `present`). Items are trimmed and deduplicated; absent or
 * blank input is `undefined`. The allow-list bounds the item count and the
 * length: twice the longest canonical value (`!` plus every value), room for
 * spaces and repeats; past it is `list_too_long`.
 *
 * @param values - Allowed values. `empty`, `present`, a leading `!` and
 *   commas are refused at declaration.
 *
 * @example
 * const StatusSchema = ListSchema(['pending', 'paid', 'cancelled'])
 * StatusSchema.parse('pending,paid') // { operator: 'in', values: ['pending', 'paid'] }
 * StatusSchema.parse('!cancelled')   // { operator: 'not_in', values: ['cancelled'] }
 */
export const ListSchema = <const T extends string>(
	values: readonly [
		T,
		...T[],
	],
) => {
	assertListValues('ListSchema', values, listPrefixes)

	const allowed = new Set<string>(values)
	const maxLength = 2 * `!${values.join(',')}`.length

	return registerParameter(
		z
			.string()
			.optional()
			.transform((value, context): List<T> | undefined => {
				if (value !== undefined) {
					const isTooLong = exceedsMaxLength(context, value.trim(), {
						code: 'list_too_long',
						max: maxLength,
					})

					if (isTooLong) {
						return z.NEVER
					}
				}

				const parsed = parseListQuery(value, listPrefixes)

				if (parsed?.operator !== 'items') {
					return parsed
				}

				const hasUnknownValue = parsed.items.some((item) => !allowed.has(item))

				if (hasUnknownValue) {
					pushIssue(context, parsed.items, {
						allowed: values,
						code: 'list_invalid_value',
					})
					return z.NEVER
				}

				return {
					operator: parsed.prefix === '!' ? 'not_in' : 'in',
					values: parsed.items as T[],
				}
			})
			.meta({
				description: `Comma-separated values; prefix with ! to exclude, or send empty / present. Allowed: ${values.join(', ')}.`,
				example: values.join(','),
			}),
		(list) => listToQuery(list),
	)
}

/**
 * Parses a list query string into a `List` without an allow-list. Useful on
 * the client where the value already went through the schema once. Returns
 * `undefined` for an item that would not survive a round trip (`,!a`).
 *
 * @example
 * queryToList('!a, b,a') // { operator: 'not_in', values: ['a', 'b'] }
 * queryToList(null)      // undefined
 */
export const queryToList = <T extends string>(
	query?: string | null,
): List<T> | undefined => {
	const parsed = parseListQuery(query, listPrefixes)

	if (parsed?.operator !== 'items') {
		return parsed
	}

	const hasAmbiguousItem = parsed.items.some((item) =>
		isAmbiguousListItem(item, listPrefixes),
	)

	if (hasAmbiguousItem) {
		return undefined
	}

	return {
		operator: parsed.prefix === '!' ? 'not_in' : 'in',
		values: parsed.items as T[],
	}
}

/**
 * Serializes a `List` back into the query-string format.
 *
 * @example
 * listToQuery({ operator: 'not_in', values: ['cancelled'] }) // '!cancelled'
 */
export const listToQuery = <T extends string>(
	list:
		| {
				operator: 'in' | 'not_in'
				values: readonly T[]
		  }
		| Presence
		| undefined,
): string | undefined => {
	if (!list) {
		return undefined
	}

	if (list.operator === 'empty' || list.operator === 'present') {
		return list.operator
	}

	if (list.values.length === 0) {
		return undefined
	}

	return `${list.operator === 'not_in' ? '!' : ''}${list.values.join(',')}`
}
