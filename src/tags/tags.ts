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
 * Output of `TagsSchema`, for an array column: `any` overlaps the values,
 * `all` contains every one, `none` contains none of them; `empty` is a null
 * or empty array.
 */
export type Tags<T extends string = string> =
	| {
			operator: 'any'
			values: T[]
	  }
	| {
			operator: 'all'
			values: T[]
	  }
	| {
			operator: 'none'
			values: T[]
	  }
	| Presence

type TagsSchemaOptions<T extends string> = {
	/** Most tags one request may carry. Defaults to 20. */
	max?: number
	/** Longest accepted tag. Defaults to 64. */
	maxLength?: number
	/**
	 * Allowed tags; omit for free-form tags. Free-form or not, a tag cannot be
	 * `empty`/`present`, start with `!` or `all:`, or hold a comma.
	 */
	values?: readonly [
		T,
		...T[],
	]
}

const defaultMaxTags = 20
const defaultMaxTagLength = 64

const prefixes = {
	'!': 'none',
	'all:': 'all',
} as const

const tagPrefixes = Object.keys(prefixes)

/**
 * Creates a Zod schema for an array (tags) column: `a,b` matches rows with
 * any of the tags, `all:a,b` rows with all of them, `!a,b` rows with none,
 * plus `empty` / `present`. `all:` replaces `+`, which a query string
 * decodes as a space. The input is capped at twice the longest canonical
 * value (`all:` plus `max` tags of `maxLength`), room for spaces and
 * repeats; past it is `tags_too_long`.
 *
 * @example
 * const LabelsSchema = TagsSchema()
 * LabelsSchema.parse('vip,late')     // { operator: 'any', values: ['vip', 'late'] }
 * LabelsSchema.parse('all:vip,late') // { operator: 'all', values: ['vip', 'late'] }
 */
export const TagsSchema = <const T extends string = string>(
	options?: TagsSchemaOptions<T>,
) => {
	assertListValues('TagsSchema', options?.values, tagPrefixes)

	const max = options?.max ?? defaultMaxTags
	const maxLength = options?.maxLength ?? defaultMaxTagLength
	const allowed = options?.values ? new Set<string>(options.values) : undefined
	const inputMaxLength = 2 * ('all:'.length + max * (maxLength + 1))

	return registerParameter(
		z
			.string()
			.optional()
			.transform((value, context): Tags<T> | undefined => {
				if (value !== undefined) {
					const isTooLong = exceedsMaxLength(context, value.trim(), {
						code: 'tags_too_long',
						max: inputMaxLength,
					})

					if (isTooLong) {
						return z.NEVER
					}
				}

				const parsed = parseListQuery(value, tagPrefixes)

				if (parsed?.operator !== 'items') {
					return parsed
				}

				const invalid = parsed.items.filter((item) => {
					if (item.length > maxLength) {
						return true
					}

					const isAmbiguous = isAmbiguousListItem(item, tagPrefixes)

					if (isAmbiguous) {
						return true
					}

					if (!allowed) {
						return false
					}

					const isAllowedTag = allowed.has(item)

					return !isAllowedTag
				})
				if (invalid.length > 0) {
					pushIssue(context, invalid, {
						allowed: options?.values,
						code: 'tags_invalid_value',
						max_length: maxLength,
					})
					return z.NEVER
				}

				if (parsed.items.length > max) {
					pushIssue(context, parsed.items.length, {
						code: 'tags_too_many',
						max,
					})
					return z.NEVER
				}

				return {
					operator:
						parsed.prefix in prefixes
							? prefixes[parsed.prefix as keyof typeof prefixes]
							: 'any',
					values: parsed.items as T[],
				}
			})
			.meta({
				description: `Comma-separated tags (at most ${max}): any of them; all:a,b for all; !a,b for none; or empty / present.`,
				example: options?.values ? options.values.join(',') : 'vip,late',
			}),
		(tags) => tagsToQuery(tags),
	)
}

/**
 * Serializes `Tags` back into the query-string format.
 *
 * @example
 * tagsToQuery({ operator: 'all', values: ['vip', 'late'] }) // 'all:vip,late'
 */
export const tagsToQuery = <T extends string>(
	tags:
		| {
				operator: 'all' | 'any' | 'none'
				values: readonly T[]
		  }
		| Presence
		| undefined,
): string | undefined => {
	if (!tags) {
		return undefined
	}

	if (tags.operator === 'empty' || tags.operator === 'present') {
		return tags.operator
	}

	if (tags.values.length === 0) {
		return undefined
	}

	const prefix =
		tags.operator === 'all' ? 'all:' : tags.operator === 'none' ? '!' : ''

	return `${prefix}${tags.values.join(',')}`
}
