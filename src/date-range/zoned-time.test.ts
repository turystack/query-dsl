import { describe, expect, it } from 'vitest'

import {
	addMonths,
	fromWallTime,
	midnight,
	toWallTime,
	type WallTime,
	weekdayOf,
} from './zoned-time.js'

const wall = (overrides: Partial<WallTime>): WallTime => ({
	...midnight({
		day: 1,
		month: 1,
		year: 2026,
	}),
	...overrides,
})

describe('zoned time', () => {
	it('should read the wall clock of a zone', () => {
		expect(
			toWallTime(new Date('2026-01-01T02:30:00.250Z'), 'America/Sao_Paulo'),
		).toEqual(
			wall({
				day: 31,
				hour: 23,
				millisecond: 250,
				minute: 30,
				month: 12,
				year: 2025,
			}),
		)
	})

	it('should pick the earlier instant for a repeated wall time', () => {
		// 23:30 on 2019-02-16 happened twice in São Paulo (-02, then -03).
		expect(
			fromWallTime(
				wall({
					day: 16,
					hour: 23,
					minute: 30,
					month: 2,
					year: 2019,
				}),
				'America/Sao_Paulo',
			),
		).toEqual(new Date('2019-02-17T01:30:00.000Z'))
	})

	it('should keep years below 100 out of the 1900s', () => {
		expect(
			fromWallTime(
				wall({
					year: 50,
				}),
				'UTC',
			).getUTCFullYear(),
		).toBe(50)
	})

	it('should clamp month arithmetic and wrap years', () => {
		expect(
			addMonths(
				wall({
					day: 31,
					month: 1,
				}),
				1,
			),
		).toMatchObject({
			day: 28,
			month: 2,
			year: 2026,
		})
		expect(
			addMonths(
				wall({
					day: 15,
					month: 11,
				}),
				-13,
			),
		).toMatchObject({
			day: 15,
			month: 10,
			year: 2025,
		})
		expect(
			addMonths(
				wall({
					day: 31,
					month: 11,
				}),
				1,
			),
		).toMatchObject({
			day: 31,
			month: 12,
			year: 2026,
		})
	})

	it('should number weekdays from Monday', () => {
		expect(
			weekdayOf(
				wall({
					day: 19,
					month: 10,
				}),
			),
		).toBe(0)
		expect(
			weekdayOf(
				wall({
					day: 25,
					month: 10,
				}),
			),
		).toBe(6)
	})
})
