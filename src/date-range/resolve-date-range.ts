import type {
	DateMathUnit,
	DateRange,
	DateRoundUnit,
	DateValue,
} from './date-range.js'
import {
	addDays,
	addMonths,
	fromWallTime,
	midnight,
	toWallTime,
	weekdayOf,
} from './zoned-time.js'

import type { Bounds } from '@/shared/bounds.js'
import type { Presence } from '@/shared/presence.js'

/**
 * A date range in absolute instants, ready for a `WHERE`. Always `range` or
 * presence: `=2024-12-31` becomes `{ greaterThanOrEqual: start of day, lessThan: next day }`.
 */
export type ResolvedDateRange =
	| ({
			operator: 'range'
	  } & Bounds<Date>)
	| Presence

export type ResolveDateRangeOptions = {
	/** Reference instant for `now`; injected so callers and tests control it. */
	now: Date
	/** IANA zone the calendar math runs in (`America/Sao_Paulo`, `UTC`…). */
	timeZone: string
}

/**
 * The span a value denotes: a point for instants and unrounded `now±N`, a
 * `[start, end)` period for calendar days and rounded date math.
 */
type Span =
	| {
			at: Date
			exact: true
	  }
	| {
			end: Date
			exact: false
			start: Date
	  }

const startOf = (unit: DateRoundUnit, instant: Date, timeZone: string) => {
	const wall = toWallTime(instant, timeZone)

	if (unit === 'y') {
		return fromWallTime(
			midnight({
				day: 1,
				month: 1,
				year: wall.year,
			}),
			timeZone,
		)
	}
	if (unit === 'M') {
		return fromWallTime(
			midnight({
				...wall,
				day: 1,
			}),
			timeZone,
		)
	}
	if (unit === 'w') {
		return fromWallTime(midnight(addDays(wall, -weekdayOf(wall))), timeZone)
	}

	return fromWallTime(midnight(wall), timeZone)
}

/**
 * Minutes and hours move the clock in elapsed time; days and up move the
 * calendar, so `now-1d` across a DST change lands on the same wall time.
 */
const shift = (
	instant: Date,
	amount: number,
	unit: DateMathUnit,
	timeZone: string,
) => {
	if (unit === 'm') {
		return new Date(instant.getTime() + amount * 60_000)
	}
	if (unit === 'h') {
		return new Date(instant.getTime() + amount * 3_600_000)
	}

	const wall = toWallTime(instant, timeZone)
	const moved =
		unit === 'd'
			? addDays(wall, amount)
			: unit === 'w'
				? addDays(wall, amount * 7)
				: addMonths(wall, unit === 'M' ? amount : amount * 12)

	return fromWallTime(moved, timeZone)
}

const toSpan = (
	value: DateValue,
	{ now, timeZone }: ResolveDateRangeOptions,
): Span => {
	if (value.kind === 'instant') {
		return {
			at: value.at,
			exact: true,
		}
	}

	if (value.kind === 'date') {
		const [year, month, day] = value.date.split('-').map(Number)
		const start = midnight({
			day,
			month,
			year,
		})

		return {
			end: fromWallTime(addDays(start, 1), timeZone),
			exact: false,
			start: fromWallTime(start, timeZone),
		}
	}

	const base = value.shift
		? shift(now, value.shift.amount, value.shift.unit, timeZone)
		: now

	if (!value.round) {
		return {
			at: base,
			exact: true,
		}
	}

	const start = startOf(value.round, base, timeZone)

	return {
		end: startOf(value.round, shift(start, 1, value.round, timeZone), timeZone),
		exact: false,
		start,
	}
}

/**
 * Resolves a parsed `DateRange` into absolute instants for `now` in
 * `timeZone`, following Elasticsearch's rounding rules for periods (a
 * calendar day or a rounded `now/d`):
 * - `>=` from the period start, `>` from the period end (after the period);
 * - `<` before the period start, `<=` until the period end (whole period in);
 * - `=` the whole period.
 *
 * This is the fix for `<=2024-12-31`: it now ends at the next midnight in
 * the requested zone instead of excluding the last day.
 *
 * Throws `RangeError` for an unknown time zone — validate it with
 * `TimezoneSchema` first.
 *
 * @example
 * resolveDateRange(DateRangeSchema.parse('<=2024-12-31')!, {
 *   now: new Date(),
 *   timeZone: 'America/Sao_Paulo',
 * })
 * // { operator: 'range', lessThan: 2025-01-01T03:00:00.000Z }
 */
export const resolveDateRange = (
	range: DateRange,
	options: ResolveDateRangeOptions,
): ResolvedDateRange => {
	if (range.operator === 'empty' || range.operator === 'present') {
		return range
	}

	if (range.operator === 'equal') {
		const span = toSpan(range.value, options)
		return span.exact
			? {
					greaterThanOrEqual: span.at,
					lessThanOrEqual: span.at,
					operator: 'range',
				}
			: {
					greaterThanOrEqual: span.start,
					lessThan: span.end,
					operator: 'range',
				}
	}

	const resolved: ResolvedDateRange = {
		operator: 'range',
	}

	if (range.greaterThanOrEqual) {
		const span = toSpan(range.greaterThanOrEqual, options)
		resolved.greaterThanOrEqual = span.exact ? span.at : span.start
	}
	if (range.greaterThan) {
		const span = toSpan(range.greaterThan, options)
		if (span.exact) {
			resolved.greaterThan = span.at
		} else {
			resolved.greaterThanOrEqual = span.end
		}
	}
	if (range.lessThan) {
		const span = toSpan(range.lessThan, options)
		resolved.lessThan = span.exact ? span.at : span.start
	}
	if (range.lessThanOrEqual) {
		const span = toSpan(range.lessThanOrEqual, options)
		if (span.exact) {
			resolved.lessThanOrEqual = span.at
		} else {
			resolved.lessThan = span.end
		}
	}

	return resolved
}
