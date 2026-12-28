import { describe, expect, it } from 'vitest'

import {
	type DateRange,
	DateRangeSchema,
	dateRangeToQuery,
	queryToDateRange,
} from './date-range.js'

const issueCode = (input: unknown) => {
	const result = DateRangeSchema.safeParse(input)
	return result.success
		? undefined
		: (
				result.error.issues[0] as {
					params?: {
						code?: string
					}
				}
			).params?.code
}

describe('DateRangeSchema', () => {
	it('should parse date-only bounds as calendar days', () => {
		expect(DateRangeSchema.parse('>=2026-01-01;<=2026-12-31')).toEqual({
			greaterThanOrEqual: {
				date: '2026-01-01',
				kind: 'date',
			},
			lessThanOrEqual: {
				date: '2026-12-31',
				kind: 'date',
			},
			operator: 'range',
		})
	})

	it('should parse ISO datetimes with an offset as instants', () => {
		expect(
			DateRangeSchema.parse(
				'>=2026-07-18T10:00:00.000Z;<2026-07-18T12:00:00-03:00',
			),
		).toEqual({
			greaterThanOrEqual: {
				at: new Date('2026-07-18T10:00:00.000Z'),
				kind: 'instant',
			},
			lessThan: {
				at: new Date('2026-07-18T12:00:00-03:00'),
				kind: 'instant',
			},
			operator: 'range',
		})
	})

	it.each([
		[
			'now',
			{
				kind: 'relative',
			},
		],
		[
			'now-30d',
			{
				kind: 'relative',
				shift: {
					amount: -30,
					unit: 'd',
				},
			},
		],
		[
			'now+2h',
			{
				kind: 'relative',
				shift: {
					amount: 2,
					unit: 'h',
				},
			},
		],
		[
			'now/M',
			{
				kind: 'relative',
				round: 'M',
			},
		],
		[
			'now-1M/M',
			{
				kind: 'relative',
				round: 'M',
				shift: {
					amount: -1,
					unit: 'M',
				},
			},
		],
		[
			'now-0d/d',
			{
				kind: 'relative',
				round: 'd',
			},
		],
	] as const)('should keep date math %s symbolic', (input, expected) => {
		expect(DateRangeSchema.parse(`>=${input}`)).toEqual({
			greaterThanOrEqual: expected,
			operator: 'range',
		})
	})

	it('should parse equality and presence', () => {
		expect(DateRangeSchema.parse('=2026-07-18')).toEqual({
			operator: 'equal',
			value: {
				date: '2026-07-18',
				kind: 'date',
			},
		})
		expect(DateRangeSchema.parse('empty')).toEqual({
			operator: 'empty',
		})
		expect(DateRangeSchema.parse('present')).toEqual({
			operator: 'present',
		})
	})

	it('should return undefined for an omitted value', () => {
		expect(DateRangeSchema.parse(undefined)).toBeUndefined()
		expect(DateRangeSchema.parse('')).toBeUndefined()
	})

	it.each([
		'2026-01-01',
		'>=2026-01-01T10:00:00',
		'>=invalid',
		'>=now-30',
		'>=now/h',
		'>=now-1q',
		'>=today',
	])('should reject invalid format %s', (input) => {
		expect(issueCode(input)).toBe('date_range_invalid_format')
	})

	it('should reject an impossible calendar date', () => {
		expect(issueCode('>=2026-02-30')).toBe('date_invalid')
	})

	it.each([
		'>=now-7d;<=now-30d',
		'>=now;<now-30d',
		'>now+1M;<=now',
		'>=now-1h;<now-90m',
		'>=2025-01-02;<2025-01-01T00:00:00Z',
		'>2025-01-01T13:00:00Z;<=2024-12-31',
	])('A4: rejects %s, empty before resolution in every zone', (input) => {
		expect(issueCode(input)).toBe('date_range_empty')
	})

	it.each([
		'>=2025-01-01;<2024-12-31T12:00:00Z',
		'>=2025-01-01T11:00:00Z;<=2024-12-31',
		'>=now-1M;<now-30d',
		'>=now/d;<now',
	])('should accept %s, non-empty in some zone or for some now', (input) => {
		expect(DateRangeSchema.safeParse(input).success).toBe(true)
	})

	it('should read a space as the + a URL decoded it from', () => {
		expect(
			DateRangeSchema.parse('<=now 7d;>=2024-01-01T00:00:00 03:00'),
		).toEqual(DateRangeSchema.parse('<=now+7d;>=2024-01-01T00:00:00+03:00'))
	})

	it.each([
		'>=9999-12-31T23:00:00-05:00',
		'>=0000-01-01T00:00:00+01:00',
	])('should reject %s, outside years 0000–9999 in UTC', (input) => {
		expect(issueCode(input)).toBe('date_invalid')
	})

	it('should cap date math shifts at about a century', () => {
		expect(issueCode('>=now-101y')).toBe('date_invalid')
		expect(issueCode('>=now-99999999m')).toBe('date_invalid')
		expect(DateRangeSchema.safeParse('>=now-100y').success).toBe(true)
		expect(DateRangeSchema.safeParse('>=now-10080m').success).toBe(true)
	})

	it('should reject duplicated operators with a stable error code', () => {
		expect(issueCode('>=2026-01-01;>=2026-02-01')).toBe(
			'date_range_duplicated_operator',
		)
	})

	it.each([
		'>2026-01-01;>=2026-02-01',
		'<now;<=now-1d',
		'=2026-01-01;<2026-02-01',
	])('should reject conflicting bounds %s', (input) => {
		expect(issueCode(input)).toBe('date_range_conflicting_bounds')
	})

	it('A4: >2025-01-01;<2024-01-01 is rejected as date_range_empty', () => {
		expect(issueCode('>2025-01-01;<2024-01-01')).toBe('date_range_empty')
	})

	it.each([
		'>2025-01-01;<2025-01-02',
		'>=2025-01-02;<2025-01-02',
		'>2025-01-01;<=2025-01-01',
		'>2025-01-01T10:00:00Z;<2025-01-01T10:00:00Z',
		'>=2025-01-01T10:00:00Z;<=2025-01-01T09:59:59Z',
	])('A4: rejects the empty interval %s', (input) => {
		expect(issueCode(input)).toBe('date_range_empty')
	})

	it.each([
		'>=2025-01-01;<=2025-01-01',
		'>2025-01-01;<=2025-01-02',
		'>=2025-01-01T10:00:00Z;<=2025-01-01T10:00:00Z',
		'>=2025-01-01;<2025-01-01T10:00:00Z',
	])(
		'should accept %s (non-empty, or only comparable once resolved)',
		(input) => {
			expect(DateRangeSchema.safeParse(input).success).toBe(true)
		},
	)

	it.each([
		'>=2026-01-01;<=2026-12-31',
		'>=now-30d/d',
		'>now-1M/M;<now/M',
		'=2026-07-18T12:00:00.000Z',
		'>=2026-07-18T10:00:00.000Z;<now+1w',
		'empty',
		'present',
	])('should round-trip %s', (query) => {
		const range = DateRangeSchema.parse(query) as DateRange

		expect(dateRangeToQuery(range)).toBe(query)
		expect(DateRangeSchema.parse(dateRangeToQuery(range))).toEqual(range)
		expect(queryToDateRange(query)).toEqual(range)
	})

	it('should serialize instants in UTC and skip invalid dates', () => {
		expect(
			dateRangeToQuery({
				greaterThanOrEqual: {
					at: new Date('2026-07-18T12:00:00-03:00'),
					kind: 'instant',
				},
				lessThanOrEqual: {
					at: new Date('invalid'),
					kind: 'instant',
				},
				operator: 'range',
			}),
		).toBe('>=2026-07-18T15:00:00.000Z')
		expect(dateRangeToQuery(undefined)).toBeUndefined()
	})

	it('should return undefined from the lightweight parser for invalid input', () => {
		expect(queryToDateRange('invalid;>=invalid;<=2026-12-31')).toBeUndefined()
		expect(queryToDateRange('  ')).toBeUndefined()
		expect(queryToDateRange(null)).toBeUndefined()
	})
})

describe('DateRangeSchema input hygiene (A5)', () => {
	it.each([
		'',
		'   ',
	])('A5: reads blank %j as absent', (input) => {
		expect(DateRangeSchema.parse(input)).toBeUndefined()
	})

	it('A5: trims padding before reading spaces as +', () => {
		expect(DateRangeSchema.parse(' >=now 7d ')).toEqual(
			DateRangeSchema.parse('>=now+7d'),
		)
	})

	it('A5: rejects input over 100 characters with date_range_too_long', () => {
		const longest =
			'>=2024-01-01T10:00:00.123456789+05:30;<=2024-12-31T10:00:00.123456789+05:30'

		expect(DateRangeSchema.safeParse(longest).success).toBe(true)
		expect(issueCode('x'.repeat(5000))).toBe('date_range_too_long')
		expect(issueCode(`>=2024-01-01;${'<=2024-12-31;'.repeat(8)}`)).toBe(
			'date_range_too_long',
		)
	})
})

describe('DateRangeSchema equal relative bounds', () => {
	it.each([
		'<now/d;>=now/d',
		'>now/w;<=now/w',
		'>now-1d/M;<now-1d/M',
		'>=now/d;<now-1d/d',
		'>=now-1h/d;<now-90m/d',
	])('rejects %s, the same period or a later one on both sides', (input) => {
		expect(issueCode(input)).toBe('date_range_empty')
	})

	it.each([
		'>=now/d;<=now/d',
		'>=now-1d/d;<now/d',
		'>=now/d;<=now-1d/d',
		'>=now/M;<now/d',
		'>=now-1M/d;<now-30d/d',
	])(
		'accepts %s, non-empty for some now or only comparable once resolved',
		(input) => {
			expect(DateRangeSchema.safeParse(input).success).toBe(true)
		},
	)
})
