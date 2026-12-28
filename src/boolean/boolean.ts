import z from 'zod'

import { registerParameter } from '@/shared/registry.js'
import { exceedsMaxLength, trimQuery } from '@/shared/text.js'

/** Longest accepted boolean text; `false` needs 5, the rest is slack. */
export const maxBooleanLength = 16

/**
 * Zod schema that coerces `"true"` and `"false"` query-string values
 * into native booleans before validating with `z.boolean()`. Input is
 * trimmed; absent or blank input is `undefined`, like every other filter;
 * over `maxBooleanLength` characters is `boolean_too_long`.
 *
 * @example
 * BooleanSchema.parse('true')    // true
 * BooleanSchema.parse('false')   // false
 * BooleanSchema.parse(undefined) // undefined
 */
export const BooleanSchema = registerParameter(
	z.preprocess((value, context) => {
		if (typeof value !== 'string') {
			return value
		}

		const text = trimQuery(value)
		if (text === undefined) {
			return undefined
		}
		const isTooLong = exceedsMaxLength(context, text, {
			code: 'boolean_too_long',
			max: maxBooleanLength,
		})

		if (isTooLong) {
			return z.NEVER
		}
		if (text === 'false') {
			return false
		}
		if (text === 'true') {
			return true
		}

		return text
	}, z.boolean().optional()),
	(value) => (value === undefined ? undefined : String(value)),
)

export type Boolean = z.infer<typeof BooleanSchema>
