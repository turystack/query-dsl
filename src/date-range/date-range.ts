import z from 'zod'

import { dayNumber } from './zoned-time.js'

import {
	type Bound,
	type BoundsFilter,
	boundsRegex,
	boundsToQuery,
	parseBounds,
} from '@/shared/bounds.js'
import { pushIssue } from '@/shared/issue.js'
import { registerParameter } from '@/shared/registry.js'
import { exceedsMaxLength, trimQuery } from '@/shared/text.js'

/** Units a relative date can move by: minutes, hours, days, weeks, months, years. */
export type DateMathUnit = 'm' | 'h' | 'd' | 'w' | 'M' | 'y'

/** Units a relative date can be rounded to (`now/M` = this month). */
export type DateRoundUnit = 'd' | 'w' | 'M' | 'y'

/**
 * One side of a date range, kept as the client wrote it:
 * - `date` — a calendar day (`2024-12-31`); it covers the whole day in the
 *   requested time zone once resolved.
 * - `instant` — a datetime with an offset; an exact point in time.
 * - `relative` — Elasticsearch-style date math (`now-30d`, `now/M`), left
 *   symbolic so a saved "last 30 days" view stays relative.
 */
export type DateValue =
	| {
			date: string
			kind: 'date'
	  }
	| {
			at: Date
			kind: 'instant'
	  }
	| {
			kind: 'relative'
			round?: DateRoundUnit
			shift?: {
				amount: number
				unit: DateMathUnit
			}
	  }

/**
 * Parsed, UNRESOLVED date range. Turning it into instants needs `now` and a
 * time zone, which the parse does not have: the database layer calls
 * `resolveDateRange(range, { now, timeZone })` with the request's `tz`.
 */
export type DateRange = BoundsFilter<DateValue>

const datePattern =
	'\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2}))?'
const dateMathPattern = 'now(?:[+-]\\d{1,8}[mhdwMy])?(?:\\/[dwMy])?'
const dateMathRegex = /^now(?:([+-])(\d{1,8})([mhdwMy]))?(?:\/([dwMy]))?$/

/** Upper bound of each unit in days, to cap a shift at about a century. */
const unitDays: Record<DateMathUnit, number> = {
	d: 1,
	h: 1 / 24,
	M: 31,
	m: 1 / 1440,
	w: 7,
	y: 366,
}
const maxShiftDays = 100 * 366

/** Longest accepted date range: two ISO datetimes with offset and fraction, with room. */
export const maxDateRangeLength = 100

const dateRangeRegex = boundsRegex(`(?:${datePattern}|${dateMathPattern})`)

const isoDateSchema = z.iso.date()
const isoDatetimeSchema = z.iso.datetime({
	offset: true,
})

const parseDateValue = (
	raw: string,
	context: Pick<z.core.ParsePayload, 'issues'>,
): DateValue | undefined => {
	const math = raw.match(dateMathRegex)

	if (math) {
		const [, sign, amount, unit, round] = math
		const value: DateValue = {
			kind: 'relative',
		}

		const shiftAmount = Number(amount)
		// Without a unit the lookup is `undefined` and the product NaN: never over.
		const shiftDays = shiftAmount * unitDays[unit as DateMathUnit]

		if (shiftDays > maxShiftDays) {
			pushIssue(context, raw, {
				code: 'date_invalid',
			})
			return undefined
		}

		if (unit && shiftAmount !== 0) {
			value.shift = {
				amount: sign === '-' ? -shiftAmount : shiftAmount,
				unit: unit as DateMathUnit,
			}
		}
		if (round) {
			value.round = round as DateRoundUnit
		}

		return value
	}

	const isDateOnly = raw.length === 10
	const valid = isDateOnly
		? isoDateSchema.safeParse(raw).success
		: isoDatetimeSchema.safeParse(raw).success

	if (!valid) {
		pushIssue(context, raw, {
			code: 'date_invalid',
		})
		return undefined
	}

	if (isDateOnly) {
		return {
			date: raw,
			kind: 'date',
		}
	}

	// An offset can push the instant out of 0000–9999 in UTC, where it would
	// serialize as `+010000-…` and no longer parse.
	const at = new Date(raw)
	const year = at.getUTCFullYear()
	if (year < 0 || year > 9999) {
		pushIssue(context, raw, {
			code: 'date_invalid',
		})
		return undefined
	}

	return {
		at,
		kind: 'instant',
	}
}

const HOUR_MILLISECONDS = 3_600_000
const DAY_MILLISECONDS = 24 * HOUR_MILLISECONDS

/** Zones span UTC−12 to UTC+14: local midnight is 14h before to 12h after UTC midnight. */
const EARLIEST_MIDNIGHT_MILLISECONDS = -14 * HOUR_MILLISECONDS
const LATEST_MIDNIGHT_MILLISECONDS = 12 * HOUR_MILLISECONDS

const unitMilliseconds: Partial<Record<DateMathUnit, number>> = {
	h: HOUR_MILLISECONDS,
	m: 60_000,
}

/**
 * Earliest instant (milliseconds) a lower bound can start at, in any zone; `undefined`
 * when it depends on `now`.
 */
const earliestStart = (bound: Bound<DateValue>) => {
	if (bound.value.kind === 'instant') {
		return bound.value.at.getTime() + (bound.inclusive ? 0 : 1)
	}
	if (bound.value.kind === 'date') {
		const day = toDayNumber(bound.value.date) + (bound.inclusive ? 0 : 1)
		return day * DAY_MILLISECONDS + EARLIEST_MIDNIGHT_MILLISECONDS
	}

	return undefined
}

/** Latest exclusive end (milliseconds) an upper bound can reach, in any zone. */
const latestEnd = (bound: Bound<DateValue>) => {
	if (bound.value.kind === 'instant') {
		return bound.value.at.getTime() + (bound.inclusive ? 1 : 0)
	}
	if (bound.value.kind === 'date') {
		const day = toDayNumber(bound.value.date) + (bound.inclusive ? 1 : 0)
		return day * DAY_MILLISECONDS + LATEST_MIDNIGHT_MILLISECONDS
	}

	return undefined
}

/**
 * Offset from `now` in milliseconds for date math whose shift is elapsed time
 * (`now`, `now-90m`, `now+2h/d`); calendar units vary with `now`.
 */
const elapsedShift = (value: DateValue) => {
	if (value.kind !== 'relative') {
		return undefined
	}
	if (!value.shift) {
		return 0
	}

	const milliseconds = unitMilliseconds[value.shift.unit]
	return milliseconds === undefined
		? undefined
		: value.shift.amount * milliseconds
}

/**
 * Whether a date range is provably empty before resolution:
 * - two calendar days compare as days (same zone on both sides);
 * - a day against an instant uses the widest zone spread (−12h…+14h), so
 *   only ranges empty in every zone are rejected;
 * - two `now`-relative values rounded alike (or both unrounded) compare when
 *   they shift by the same unit, one of them is plain `now`, or both shift
 *   by elapsed time; rounded ones are periods, so `<now/d;>=now/d` is empty.
 * Anything else is left to resolution, where it yields no rows.
 */
const isDateRangeEmpty = (
	lower: Bound<DateValue>,
	upper: Bound<DateValue>,
): boolean | undefined => {
	const low = lower.value
	const high = upper.value

	if (low.kind === 'date' && high.kind === 'date') {
		const start = toDayNumber(low.date) + (lower.inclusive ? 0 : 1)
		const end = toDayNumber(high.date) + (upper.inclusive ? 1 : 0)
		return start >= end
	}

	if (low.kind === 'relative' || high.kind === 'relative') {
		if (low.kind !== 'relative' || high.kind !== 'relative') {
			return undefined
		}

		// Only values rounded alike (or both unrounded) compare.
		if (low.round !== high.round) {
			return undefined
		}

		// Shifts in one unit (or against plain `now`) order like their
		// amounts; elapsed units (m, h) also compare across units.
		const sameUnit =
			low.shift === undefined ||
			high.shift === undefined ||
			low.shift.unit === high.shift.unit
		const lowShift = sameUnit ? (low.shift?.amount ?? 0) : elapsedShift(low)
		const highShift = sameUnit ? (high.shift?.amount ?? 0) : elapsedShift(high)

		if (lowShift === undefined || highShift === undefined) {
			return undefined
		}

		const bothInclusive = lower.inclusive && upper.inclusive

		if (!low.round) {
			return bothInclusive ? lowShift > highShift : lowShift >= highShift
		}

		// Rounded values are periods, and rounding keeps order: a lower shift
		// at or past the upper one starts in the same period or a later one.
		// `>=P;<P`, `>P;<=P` and `>P;<P` then hold nothing (`<now/d;>=now/d`);
		// `>=P;<=P` is the whole period. Past that, only resolution can tell.
		if (lowShift < highShift) {
			return undefined
		}
		if (!bothInclusive) {
			return true
		}

		return lowShift === highShift ? false : undefined
	}

	const start = earliestStart(lower)
	const end = latestEnd(upper)

	return start !== undefined && end !== undefined ? start >= end : undefined
}

const toDayNumber = (date: string) => {
	const [year, month, day] = date.split('-').map(Number)
	return dayNumber({
		day,
		month,
		year,
	})
}

/**
 * Zod schema that parses a semicolon-separated date range
 * (`>=2024-01-01;<=2024-12-31`, `>=now-30d`, `>=now/M`, `empty`) into an
 * unresolved `DateRange`. Input is trimmed; absent or blank input is
 * `undefined`; over `maxDateRangeLength` characters is `date_range_too_long`.
 *
 * Rejects duplicated or conflicting operators and ranges that are provably
 * empty (two calendar days, or two instants). Bounds that only become
 * comparable once resolved (relative vs absolute) resolve to an empty
 * interval instead of an error.
 *
 * @example
 * DateRangeSchema.parse('>=now-30d')
 * // { operator: 'range', greaterThanOrEqual: { kind: 'relative', shift: { amount: -30, unit: 'd' } } }
 * DateRangeSchema.parse('<=2024-12-31')
 * // { operator: 'range', lessThanOrEqual: { kind: 'date', date: '2024-12-31' } }
 */
export const DateRangeSchema = registerParameter(
	z
		.string()
		.optional()
		.transform((value, context) => {
			// Trimmed first: no value starts or ends with `+`, so an edge space
			// is padding, never a decoded `+`.
			const text = trimQuery(value)
			if (text === undefined) {
				return undefined
			}
			const isTooLong = exceedsMaxLength(context, text, {
				code: 'date_range_too_long',
				max: maxDateRangeLength,
			})

			if (isTooLong) {
				return z.NEVER
			}

			// A hand-written `now+7d` or `+03:00` reaches the server with `+`
			// decoded as a space; the grammar has no other use for spaces.
			return parseBounds<DateValue>(text.replaceAll(' ', '+'), context, {
				codePrefix: 'date_range',
				isEmpty: isDateRangeEmpty,
				parseValue: parseDateValue,
				regex: dateRangeRegex,
			})
		})
		.meta({
			description:
				'Operators: >, >=, <, <=, = (joined by ;), or empty / present. Values: YYYY-MM-DD (whole day in tz), ISO datetime with offset, or now[±N(m|h|d|w|M|y)][/(d|w|M|y)].',
			example: '>=now-30d/d;<=2024-12-31',
		}),
	(range) => dateRangeToQuery(range),
)

const formatDateValue = (value: DateValue) => {
	if (value.kind === 'date') {
		return value.date
	}

	if (value.kind === 'instant') {
		const isInvalidInstant = Number.isNaN(value.at.getTime())

		return isInvalidInstant ? undefined : value.at.toISOString()
	}

	const shift = value.shift
		? `${value.shift.amount < 0 ? '-' : '+'}${Math.abs(value.shift.amount)}${value.shift.unit}`
		: ''
	const round = value.round ? `/${value.round}` : ''

	return `now${shift}${round}`
}

/**
 * Serializes a `DateRange` back into the query-string format. Calendar days
 * stay `YYYY-MM-DD`, instants become ISO 8601 in UTC, relative values keep
 * their date math.
 *
 * @example
 * dateRangeToQuery({ operator: 'range', greaterThanOrEqual: { kind: 'relative', round: 'M' } }) // '>=now/M'
 */
export const dateRangeToQuery = (range: DateRange | undefined) =>
	boundsToQuery(range, formatDateValue)

/**
 * Parses a date range query string with the same rules as `DateRangeSchema`,
 * returning `undefined` instead of throwing when it is absent or invalid.
 *
 * @example
 * queryToDateRange('>=2024-01-01') // { operator: 'range', greaterThanOrEqual: { kind: 'date', date: '2024-01-01' } }
 */
export const queryToDateRange = (query: string | null | undefined) =>
	DateRangeSchema.safeParse(query ?? undefined).data
