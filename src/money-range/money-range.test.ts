import { describe, expect, it } from 'vitest'

import { MoneyRangeSchema } from './money-range.js'

import { rangeToQuery } from '@/number-range/number-range.js'

const issueCode = (input: unknown) => {
	const result = MoneyRangeSchema.safeParse(input)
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

describe('MoneyRangeSchema', () => {
	it('should parse integer cents', () => {
		expect(MoneyRangeSchema.parse('>=1000;<=5000')).toEqual({
			greaterThanOrEqual: 1000,
			lessThanOrEqual: 5000,
			operator: 'range',
		})
		expect(MoneyRangeSchema.parse('=-250')).toEqual({
			operator: 'equal',
			value: -250,
		})
		expect(MoneyRangeSchema.parse('empty')).toEqual({
			operator: 'empty',
		})
		expect(MoneyRangeSchema.parse(undefined)).toBeUndefined()
	})

	it.each([
		'>=10.5',
		'=10.00',
		'>=1e3',
	])('should reject non-integer amount %s', (input) => {
		expect(issueCode(input)).toBe('money_range_invalid_format')
	})

	it('should reject amounts beyond the safe integer range', () => {
		expect(issueCode('<=9007199254740993')).toBe('money_range_invalid_format')
	})

	it('should apply the range laws with money-prefixed codes', () => {
		expect(issueCode('>500;<300')).toBe('money_range_empty')
		expect(issueCode('>500;>=600')).toBe('money_range_conflicting_bounds')
		expect(issueCode('>=1;>=2')).toBe('money_range_duplicated_operator')
	})

	it.each([
		'>5;<6',
		'>5;<=5',
		'>=6;<6',
	])('A2: rejects %s, which holds no whole cent', (input) => {
		expect(issueCode(input)).toBe('money_range_empty')
	})

	it.each([
		'>5;<7',
		'>=5;<6',
		'>5;<=6',
	])('should accept %s, which holds a whole cent', (input) => {
		expect(MoneyRangeSchema.safeParse(input).success).toBe(true)
	})

	it('should round-trip through rangeToQuery', () => {
		const range = {
			greaterThanOrEqual: 1000,
			lessThan: 5000,
			operator: 'range',
		} as const

		expect(MoneyRangeSchema.parse(rangeToQuery(range))).toEqual(range)
	})
})

describe('MoneyRangeSchema input hygiene (A5)', () => {
	it.each([
		'',
		'   ',
	])('A5: reads blank %j as absent', (input) => {
		expect(MoneyRangeSchema.parse(input)).toBeUndefined()
	})

	it('A5: trims a padded value', () => {
		expect(MoneyRangeSchema.parse(' >=5 ')).toEqual({
			greaterThanOrEqual: 5,
			operator: 'range',
		})
	})

	it('A5: rejects input over 64 characters with money_range_too_long', () => {
		const longest = '>=-9007199254740991;<=9007199254740991'

		expect(MoneyRangeSchema.safeParse(longest).success).toBe(true)
		expect(issueCode(`${longest};${'1'.repeat(30)}`)).toBe(
			'money_range_too_long',
		)
		expect(issueCode('x'.repeat(5000))).toBe('money_range_too_long')
	})
})
