import z from 'zod'

import { pushIssue } from '@/shared/issue.js'
import { registerParameter } from '@/shared/registry.js'
import { exceedsMaxLength, trimQuery } from '@/shared/text.js'

/** Area/Location names (`America/Sao_Paulo`) and bare ones (`UTC`, `EST5EDT`); never raw offsets. */
const ianaNameRegex = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/

/** The zone used when the client sends none. */
export const defaultTimezone = 'UTC'

/** Longest accepted zone name; the longest IANA names run about 32. */
export const maxTimezoneLength = 64

/**
 * Canonical IANA name for `value`, or `undefined` when the runtime does not
 * know it. `america/sao_paulo` → `America/Sao_Paulo`.
 */
export const canonicalTimezone = (value: string) => {
	const isIanaName = ianaNameRegex.test(value)

	if (!isIanaName) {
		return undefined
	}

	try {
		return new Intl.DateTimeFormat('en-US', {
			timeZone: value,
		}).resolvedOptions().timeZone
	} catch {
		return undefined
	}
}

/**
 * Zod schema for the request's time zone (conventionally the `tz` param):
 * an IANA name, canonicalised, `UTC` when absent or blank. Input is trimmed,
 * and a space reads as `+` (`Etc/GMT 3` is `Etc/GMT+3` decoded); over
 * `maxTimezoneLength` characters is `timezone_too_long`. It is what relative
 * dates and calendar days are resolved in — pass it to `resolveDateRange`.
 *
 * @example
 * TimezoneSchema.parse('America/Sao_Paulo') // 'America/Sao_Paulo'
 * TimezoneSchema.parse(undefined)           // 'UTC'
 * TimezoneSchema.parse('-03:00')            // throws timezone_invalid
 */
export const TimezoneSchema = registerParameter(
	z
		.string()
		.optional()
		.transform((value, context) => {
			const text = trimQuery(value)
			if (text === undefined) {
				return defaultTimezone
			}
			const isTooLong = exceedsMaxLength(context, text, {
				code: 'timezone_too_long',
				max: maxTimezoneLength,
			})

			if (isTooLong) {
				return z.NEVER
			}

			// A hand-written `Etc/GMT+3` reaches the server with `+` decoded as a
			// space; IANA names hold no spaces.
			const timeZone = canonicalTimezone(text.replaceAll(' ', '+'))
			if (!timeZone) {
				pushIssue(context, text, {
					code: 'timezone_invalid',
				})
				return z.NEVER
			}

			return timeZone
		})
		.meta({
			description: `IANA time zone for relative dates and calendar days. Defaults to ${defaultTimezone}.`,
			example: 'America/Sao_Paulo',
		}),
	(timeZone) => (timeZone === defaultTimezone ? undefined : timeZone),
)

export type Timezone = z.output<typeof TimezoneSchema>
