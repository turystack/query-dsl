/**
 * Calendar arithmetic in an IANA time zone on top of `Intl` alone — no date
 * library. Wall time is what a clock in that zone shows; instants are `Date`.
 */

export type WallTime = {
	day: number
	hour: number
	millisecond: number
	minute: number
	month: number
	second: number
	year: number
}

const DAY_MILLISECONDS = 86_400_000

const formatters = new Map<string, Intl.DateTimeFormat>()

const formatterFor = (timeZone: string) => {
	let formatter = formatters.get(timeZone)

	if (!formatter) {
		formatter = new Intl.DateTimeFormat('en-US', {
			day: '2-digit',
			hour: '2-digit',
			hourCycle: 'h23',
			minute: '2-digit',
			month: '2-digit',
			second: '2-digit',
			timeZone,
			year: 'numeric',
		})
		formatters.set(timeZone, formatter)
	}

	return formatter
}

/** `Date.UTC` without its 0–99 → 1900s year mapping. */
const utcEpoch = (wall: WallTime) => {
	const date = new Date(0)
	date.setUTCFullYear(wall.year, wall.month - 1, wall.day)
	date.setUTCHours(wall.hour, wall.minute, wall.second, wall.millisecond)
	return date.getTime()
}

const fromUtcEpoch = (epoch: number): WallTime => {
	const date = new Date(epoch)
	return {
		day: date.getUTCDate(),
		hour: date.getUTCHours(),
		millisecond: date.getUTCMilliseconds(),
		minute: date.getUTCMinutes(),
		month: date.getUTCMonth() + 1,
		second: date.getUTCSeconds(),
		year: date.getUTCFullYear(),
	}
}

export const toWallTime = (instant: Date, timeZone: string): WallTime => {
	const parts = formatterFor(timeZone).formatToParts(instant)
	const read = (type: Intl.DateTimeFormatPartTypes) =>
		Number(parts.find((part) => part.type === type)?.value)

	return {
		day: read('day'),
		hour: read('hour'),
		millisecond: instant.getUTCMilliseconds(),
		minute: read('minute'),
		month: read('month'),
		second: read('second'),
		year: read('year'),
	}
}

const offsetAt = (epoch: number, timeZone: string) =>
	utcEpoch(toWallTime(new Date(epoch), timeZone)) - epoch

/**
 * The instant a clock in `timeZone` shows `wall`. When the wall time is
 * repeated (DST fall-back) the earlier instant wins; when it is skipped
 * (DST spring-forward) the first instant after the gap wins — so the start
 * of a day whose midnight does not exist is its first real minute.
 */
export const fromWallTime = (wall: WallTime, timeZone: string): Date => {
	const local = utcEpoch(wall)
	const candidates = [
		local - offsetAt(local - DAY_MILLISECONDS, timeZone),
		local - offsetAt(local + DAY_MILLISECONDS, timeZone),
	]
	const exact = candidates.filter(
		(candidate) =>
			utcEpoch(toWallTime(new Date(candidate), timeZone)) === local,
	)

	return new Date(
		exact.length > 0 ? Math.min(...exact) : Math.max(...candidates),
	)
}

/** Moves a wall time by whole calendar days (normalising month/year). */
export const addDays = (wall: WallTime, days: number): WallTime => {
	const moved = fromUtcEpoch(
		utcEpoch({
			...wall,
			hour: 0,
			millisecond: 0,
			minute: 0,
			second: 0,
		}) +
			days * DAY_MILLISECONDS,
	)

	return {
		...wall,
		day: moved.day,
		month: moved.month,
		year: moved.year,
	}
}

/** Moves a wall time by calendar months, clamping the day (Jan 31 + 1M = Feb 28). */
export const addMonths = (wall: WallTime, months: number): WallTime => {
	const index = wall.year * 12 + (wall.month - 1) + months
	const year = Math.floor(index / 12)
	const month = index - year * 12 + 1
	const lastDay = fromUtcEpoch(
		utcEpoch({
			...wall,
			day: 1,
			month: month === 12 ? 1 : month + 1,
			year: month === 12 ? year + 1 : year,
		}) - DAY_MILLISECONDS,
	).day

	return {
		...wall,
		day: Math.min(wall.day, lastDay),
		month,
		year,
	}
}

/** ISO weekday with Monday = 0. */
export const weekdayOf = (wall: WallTime) =>
	(new Date(
		utcEpoch({
			...wall,
			hour: 0,
			millisecond: 0,
			minute: 0,
			second: 0,
		}),
	).getUTCDay() +
		6) %
	7

/** Day number since the epoch for a calendar date — compares dates without a zone. */
export const dayNumber = (wall: Pick<WallTime, 'day' | 'month' | 'year'>) =>
	utcEpoch({
		...wall,
		hour: 0,
		millisecond: 0,
		minute: 0,
		second: 0,
	}) / DAY_MILLISECONDS

export const midnight = (
	wall: Pick<WallTime, 'day' | 'month' | 'year'>,
): WallTime => ({
	day: wall.day,
	hour: 0,
	millisecond: 0,
	minute: 0,
	month: wall.month,
	second: 0,
	year: wall.year,
})
