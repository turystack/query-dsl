import z from 'zod'

import {
	type BoundsFilter,
	boundsRegex,
	boundsToQuery,
	isEmptyOrdered,
	parseBounds,
} from '@/shared/bounds.js'
import { pushIssue } from '@/shared/issue.js'
import { registerParameter } from '@/shared/registry.js'
import { exceedsMaxLength, trimQuery } from '@/shared/text.js'

/** Validates the `>=10;<=50` numeric range query format. */
const rangeRegex = boundsRegex('-?\\d+(?:\\.\\d+)?')
const plainNumberRegex = /^-?\d+(?:\.\d+)?$/

/** Longest accepted range: two bounds with room for long decimals. */
export const maxRangeLength = 100

/**
 * Zod schema that parses a semicolon-separated range string (e.g. `>=10;<=50`)
 * into a discriminated `Range`. Input is trimmed; absent or blank input is
 * `undefined`; over `maxRangeLength` characters is `range_too_long`.
 *
 * Rejects duplicated operators, `>`/`>=` (or `<`/`<=`) together, `=` next to
 * any bound, intervals that hold no number (`>5;<3`), and numbers that only
 * print in exponent notation (`1e21`, `1e-7`). `-0` becomes `0`.
 *
 * @example
 * RangeSchema.parse('>=10;<=50') // { operator: 'range', greaterThanOrEqual: 10, lessThanOrEqual: 50 }
 * RangeSchema.parse('=42')       // { operator: 'equal', value: 42 }
 * RangeSchema.parse('empty')     // { operator: 'empty' }
 */
export const RangeSchema = registerParameter(
	z
		.string()
		.optional()
		.transform((value, context) => {
			const text = trimQuery(value)
			if (text === undefined) {
				return undefined
			}
			const isTooLong = exceedsMaxLength(context, text, {
				code: 'range_too_long',
				max: maxRangeLength,
			})

			if (isTooLong) {
				return z.NEVER
			}

			return parseBounds<number>(text, context, {
				codePrefix: 'range',
				isEmpty: (lower, upper) =>
					isEmptyOrdered(lower, upper, (bound) => bound),
				parseValue: (raw, issues) => {
					const number = Number(raw)
					// Too large or too precise for plain notation: it would serialize
					// as `1e+21` and no longer parse.
					const isPlainNumber = plainNumberRegex.test(String(number))

					if (!isPlainNumber) {
						pushIssue(issues, raw, {
							code: 'range_invalid_format',
						})
						return undefined
					}
					return number === 0 ? 0 : number
				},
				regex: rangeRegex,
			})
		})
		.meta({
			description:
				'Available operators: >, >=, <, <=, = (joined by ;), or empty / present.',
			example: '>=10;<=50',
		}),
	(range) => rangeToQuery(range),
)

export type Range = BoundsFilter<number>

/**
 * Serializes a `Range` back into the query-string format, skipping
 * non-finite bounds.
 *
 * @example
 * rangeToQuery({ operator: 'range', greaterThanOrEqual: 10, lessThanOrEqual: 50 }) // '>=10;<=50'
 */
export const rangeToQuery = (range: Range | undefined) =>
	boundsToQuery(range, (value) => {
		const isFiniteValue = Number.isFinite(value)

		return isFiniteValue ? String(value) : undefined
	})

/**
 * Parses a range query string with the same rules as `RangeSchema`,
 * returning `undefined` instead of throwing when it is absent or invalid.
 *
 * @example
 * queryToRange('>=10;<=50') // { operator: 'range', greaterThanOrEqual: 10, lessThanOrEqual: 50 }
 * queryToRange('>5;<3')     // undefined
 */
export const queryToRange = (query: string | null | undefined) =>
	RangeSchema.safeParse(query ?? undefined).data
