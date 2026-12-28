import { describe, expect, it } from 'vitest'

import { queryToRange, RangeSchema, rangeToQuery } from './number-range.js'

const issueCode = (input: unknown) => {
	const result = RangeSchema.safeParse(input)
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

describe('RangeSchema', () => {
	it.each([
		[
			'>=10;<=50',
			{
				greaterThanOrEqual: 10,
				lessThanOrEqual: 50,
				operator: 'range',
			},
		],
		[
			'>-10.5;<0',
			{
				greaterThan: -10.5,
				lessThan: 0,
				operator: 'range',
			},
		],
		[
			'>=5;<=5',
			{
				greaterThanOrEqual: 5,
				lessThanOrEqual: 5,
				operator: 'range',
			},
		],
		[
			'=42',
			{
				operator: 'equal',
				value: 42,
			},
		],
		[
			'empty',
			{
				operator: 'empty',
			},
		],
		[
			'present',
			{
				operator: 'present',
			},
		],
	] as const)('should parse %s', (input, expected) => {
		expect(RangeSchema.parse(input)).toEqual(expected)
	})

	it.each([
		'10',
		'>=',
		'>=1e3',
		'>=NaN',
		'>= 10',
		'empty;>=1',
		'EMPTY',
	])('should reject invalid format %j', (input) => {
		expect(issueCode(input)).toBe('range_invalid_format')
	})

	it('should reject a number too large to be finite before parsing it', () => {
		expect(issueCode(`<=${'9'.repeat(400)}`)).toBe('range_too_long')
		expect(issueCode(`<=${'9'.repeat(98)}`)).toBe('range_invalid_format')
	})

	it.each([
		'=1000000000000000000000',
		'>=0.0000001',
	])('should reject %s, which only prints in exponent notation', (input) => {
		expect(issueCode(input)).toBe('range_invalid_format')
	})

	it('should normalise -0 to 0', () => {
		expect(
			Object.is(
				(
					RangeSchema.parse('=-0') as {
						value: number
					}
				).value,
				0,
			),
		).toBe(true)
	})

	it('A6: accepts an absent or empty value as undefined', () => {
		expect(RangeSchema.parse(undefined)).toBeUndefined()
		expect(RangeSchema.parse('')).toBeUndefined()
	})

	it('should reject duplicated operators with a stable error code', () => {
		expect(issueCode('>=10;>=20')).toBe('range_duplicated_operator')
	})

	it('A2: >5;<3 holds no number and is rejected as range_empty', () => {
		expect(issueCode('>5;<3')).toBe('range_empty')
	})

	it.each([
		'>5;<5',
		'>=5;<5',
		'>5;<=5',
	])('A2: rejects the empty interval %s', (input) => {
		expect(issueCode(input)).toBe('range_empty')
	})

	it.each([
		'>5;>=6',
		'<5;<=6',
		'=5;>1',
		'<=9;=5',
	])('A3: rejects conflicting bounds %s', (input) => {
		expect(issueCode(input)).toBe('range_conflicting_bounds')
	})

	it('should round-trip serialized ranges', () => {
		const range = {
			greaterThan: -10.5,
			lessThanOrEqual: 50,
			operator: 'range',
		} as const
		const query = rangeToQuery(range)

		expect(query).toBe('>-10.5;<=50')
		expect(RangeSchema.parse(query)).toEqual(range)
		expect(queryToRange(query)).toEqual(range)
	})

	it.each([
		{
			operator: 'equal',
			value: 7,
		},
		{
			operator: 'empty',
		},
		{
			operator: 'present',
		},
		{
			greaterThanOrEqual: 0,
			lessThan: 100,
			operator: 'range',
		},
	] as const)('should round-trip %j', (range) => {
		expect(RangeSchema.parse(rangeToQuery(range))).toEqual(range)
	})

	it('should return undefined from the lightweight parser for invalid input', () => {
		expect(queryToRange('>5;<3')).toBeUndefined()
		expect(queryToRange('invalid')).toBeUndefined()
		expect(queryToRange(null)).toBeUndefined()
	})

	it('should omit non-finite range values when serializing', () => {
		expect(
			rangeToQuery({
				greaterThan: Number.NaN,
				lessThanOrEqual: 10,
				operator: 'range',
			}),
		).toBe('<=10')
		expect(
			rangeToQuery({
				operator: 'equal',
				value: Number.POSITIVE_INFINITY,
			}),
		).toBeUndefined()
		expect(rangeToQuery(undefined)).toBeUndefined()
	})
})

describe('RangeSchema input hygiene (A5)', () => {
	it.each([
		'',
		'   ',
		'\t \n',
	])('A5: reads blank %j as absent', (input) => {
		expect(RangeSchema.parse(input)).toBeUndefined()
	})

	it('A5: trims a padded value', () => {
		expect(RangeSchema.parse(' >=5 ')).toEqual({
			greaterThanOrEqual: 5,
			operator: 'range',
		})
	})

	it('A5: rejects input over the cap with range_too_long', () => {
		const result = RangeSchema.safeParse(`>=${'1'.repeat(99)}`)

		expect(result.success).toBe(false)
		expect(result.error?.issues[0]).toMatchObject({
			params: {
				code: 'range_too_long',
				max: 100,
			},
		})
		expect(issueCode('x'.repeat(5000))).toBe('range_too_long')
		expect(RangeSchema.safeParse(`>=0.${'1'.repeat(96)}`).success).toBe(true)
	})
})
