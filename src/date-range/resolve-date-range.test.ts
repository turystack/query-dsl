import { describe, expect, it } from 'vitest'

import { type DateRange, DateRangeSchema } from './date-range.js'
import { resolveDateRange } from './resolve-date-range.js'

const resolve = (query: string, now: string, timeZone = 'UTC') =>
	resolveDateRange(DateRangeSchema.parse(query) as DateRange, {
		now: new Date(now),
		timeZone,
	})

const NOW = '2026-10-23T12:00:00.000Z'

describe('resolveDateRange', () => {
	it('A1: <=2024-12-31 covers the whole day in the requested timezone', () => {
		const utc = resolve('<=2024-12-31', NOW)

		expect(utc).toEqual({
			lessThan: new Date('2025-01-01T00:00:00.000Z'),
			operator: 'range',
		})
		// The record that used to fall outside: 31/12 15:00.
		expect(
			new Date('2024-12-31T15:00:00Z') <
				(
					utc as {
						lessThan: Date
					}
				).lessThan,
		).toBe(true)

		expect(resolve('<=2024-12-31', NOW, 'America/Sao_Paulo')).toEqual({
			lessThan: new Date('2025-01-01T03:00:00.000Z'),
			operator: 'range',
		})
	})

	it('A1: >2024-12-31 starts after the whole day', () => {
		expect(resolve('>2024-12-31', NOW, 'America/Sao_Paulo')).toEqual({
			greaterThanOrEqual: new Date('2025-01-01T03:00:00.000Z'),
			operator: 'range',
		})
	})

	it('should resolve <2024-12-31 and >=2024-12-31 at the start of the day', () => {
		expect(resolve('>=2024-12-01;<2024-12-31', NOW, 'Asia/Tokyo')).toEqual({
			greaterThanOrEqual: new Date('2024-11-30T15:00:00.000Z'),
			lessThan: new Date('2024-12-30T15:00:00.000Z'),
			operator: 'range',
		})
	})

	it('should resolve =<day> to that whole day', () => {
		expect(resolve('=2024-12-31', NOW, 'America/Sao_Paulo')).toEqual({
			greaterThanOrEqual: new Date('2024-12-31T03:00:00.000Z'),
			lessThan: new Date('2025-01-01T03:00:00.000Z'),
			operator: 'range',
		})
	})

	it('should keep instants exact', () => {
		expect(
			resolve('>2024-12-31T10:00:00Z;<=2025-01-01T10:00:00Z', NOW),
		).toEqual({
			greaterThan: new Date('2024-12-31T10:00:00Z'),
			lessThanOrEqual: new Date('2025-01-01T10:00:00Z'),
			operator: 'range',
		})
		expect(resolve('=2024-12-31T10:00:00Z', NOW)).toEqual({
			greaterThanOrEqual: new Date('2024-12-31T10:00:00Z'),
			lessThanOrEqual: new Date('2024-12-31T10:00:00Z'),
			operator: 'range',
		})
	})

	it('should resolve last 30 days relative to now', () => {
		expect(resolve('>=now-30d', NOW)).toEqual({
			greaterThanOrEqual: new Date('2026-09-23T12:00:00.000Z'),
			operator: 'range',
		})
		expect(resolve('>now-36h;<now+15m', NOW)).toEqual({
			greaterThan: new Date('2026-10-22T00:00:00.000Z'),
			lessThan: new Date('2026-10-23T12:15:00.000Z'),
			operator: 'range',
		})
	})

	it('should resolve this month in the requested timezone', () => {
		// 2026-10-01T01:00Z is still 30 September in São Paulo.
		expect(
			resolve('>=now/M', '2026-10-01T01:00:00.000Z', 'America/Sao_Paulo'),
		).toEqual({
			greaterThanOrEqual: new Date('2026-09-01T03:00:00.000Z'),
			operator: 'range',
		})
	})

	it('should resolve today, this week and this year as whole periods', () => {
		expect(resolve('=now/d', NOW)).toEqual({
			greaterThanOrEqual: new Date('2026-10-23T00:00:00.000Z'),
			lessThan: new Date('2026-10-24T00:00:00.000Z'),
			operator: 'range',
		})
		// 2026-10-23 is a Friday; weeks start on Monday.
		expect(resolve('=now/w', NOW)).toEqual({
			greaterThanOrEqual: new Date('2026-10-19T00:00:00.000Z'),
			lessThan: new Date('2026-10-26T00:00:00.000Z'),
			operator: 'range',
		})
		expect(resolve('<=now/y', NOW)).toEqual({
			lessThan: new Date('2027-01-01T00:00:00.000Z'),
			operator: 'range',
		})
		expect(resolve('>now/d', NOW)).toEqual({
			greaterThanOrEqual: new Date('2026-10-24T00:00:00.000Z'),
			operator: 'range',
		})
	})

	it('should resolve last month as a closed period', () => {
		expect(resolve('>=now-1M/M;<now/M', NOW)).toEqual({
			greaterThanOrEqual: new Date('2026-09-01T00:00:00.000Z'),
			lessThan: new Date('2026-10-01T00:00:00.000Z'),
			operator: 'range',
		})
	})

	it('should clamp month and year shifts to the end of the month', () => {
		expect(resolve('>=now-1M', '2026-03-31T12:00:00.000Z')).toEqual({
			greaterThanOrEqual: new Date('2026-02-28T12:00:00.000Z'),
			operator: 'range',
		})
		expect(resolve('>=now-1y', '2024-02-29T12:00:00.000Z')).toEqual({
			greaterThanOrEqual: new Date('2023-02-28T12:00:00.000Z'),
			operator: 'range',
		})
		expect(resolve('>=now-2w', NOW)).toEqual({
			greaterThanOrEqual: new Date('2026-10-09T12:00:00.000Z'),
			operator: 'range',
		})
	})

	it('should shift days on the calendar across a DST change', () => {
		// 2026-03-08 12:00 EDT; a day earlier is 12:00 EST — 23 hours back.
		expect(
			resolve('>=now-1d', '2026-03-08T16:00:00.000Z', 'America/New_York'),
		).toEqual({
			greaterThanOrEqual: new Date('2026-03-07T17:00:00.000Z'),
			operator: 'range',
		})
	})

	it('should start a day whose midnight is skipped at its first real minute', () => {
		// São Paulo jumped from 00:00 to 01:00 on 2018-11-04.
		expect(resolve('=2018-11-04', NOW, 'America/Sao_Paulo')).toEqual({
			greaterThanOrEqual: new Date('2018-11-04T03:00:00.000Z'),
			lessThan: new Date('2018-11-05T02:00:00.000Z'),
			operator: 'range',
		})
	})

	it('should cover a 25-hour day when the clock falls back', () => {
		// São Paulo went from 00:00 back to 23:00 on 2019-02-17.
		expect(resolve('=2019-02-16', NOW, 'America/Sao_Paulo')).toEqual({
			greaterThanOrEqual: new Date('2019-02-16T02:00:00.000Z'),
			lessThan: new Date('2019-02-17T03:00:00.000Z'),
			operator: 'range',
		})
	})

	it('should pass presence filters through', () => {
		expect(resolve('empty', NOW)).toEqual({
			operator: 'empty',
		})
		expect(resolve('present', NOW)).toEqual({
			operator: 'present',
		})
	})

	it('should throw for an unknown time zone', () => {
		expect(() => resolve('>=now/d', NOW, 'Mars/Olympus')).toThrow(RangeError)
	})
})
