import z from 'zod'

import { type Range, rangeToQuery } from '@/number-range/number-range.js'
import { boundsRegex, parseBounds } from '@/shared/bounds.js'
import { pushIssue } from '@/shared/issue.js'
import { registerParameter } from '@/shared/registry.js'
import { exceedsMaxLength, trimQuery } from '@/shared/text.js'

/** Integers only: money travels in cents, so `10.5` is a client bug. */
const moneyRangeRegex = boundsRegex('-?\\d+')

/** Longest accepted money range: two bounds of up to 16 digits each, with room. */
export const maxMoneyRangeLength = 64

/**
 * Zod schema for a money range in integer cents (`>=1000;<=5000` is
 * R$ 10,00 to R$ 50,00). Same grammar and laws as `RangeSchema`, but
 * decimals and amounts beyond `Number.MAX_SAFE_INTEGER` are rejected.
 * Input is trimmed; blank is `undefined`; over `maxMoneyRangeLength`
 * characters is `money_range_too_long`.
 *
 * @example
 * MoneyRangeSchema.parse('>=1000;<=5000') // { operator: 'range', greaterThanOrEqual: 1000, lessThanOrEqual: 5000 }
 * MoneyRangeSchema.parse('>=10.5')        // throws money_range_invalid_format
 */
export const MoneyRangeSchema = registerParameter(
	z
		.string()
		.optional()
		.transform((value, context) => {
			const text = trimQuery(value)
			if (text === undefined) {
				return undefined
			}
			const isTooLong = exceedsMaxLength(context, text, {
				code: 'money_range_too_long',
				max: maxMoneyRangeLength,
			})

			if (isTooLong) {
				return z.NEVER
			}

			return parseBounds<number>(text, context, {
				codePrefix: 'money_range',
				// Cents are integers: `>5;<6` holds none, so exclusive bounds
				// become the next inclusive cent before comparing.
				isEmpty: (lower, upper) =>
					(lower.inclusive ? lower.value : lower.value + 1) >
					(upper.inclusive ? upper.value : upper.value - 1),
				parseValue: (raw, issues) => {
					const cents = Number(raw)
					const isSafeCents = Number.isSafeInteger(cents)

					if (!isSafeCents) {
						pushIssue(issues, raw, {
							code: 'money_range_invalid_format',
						})
						return undefined
					}
					return cents === 0 ? 0 : cents
				},
				regex: moneyRangeRegex,
			})
		})
		.meta({
			description:
				'Amount in integer cents. Operators: >, >=, <, <=, = (joined by ;), or empty / present.',
			example: '>=1000;<=5000',
		}),
	(range) => rangeToQuery(range),
)

/** A money range: a `Range` whose numbers are integer cents. */
export type MoneyRange = Range
