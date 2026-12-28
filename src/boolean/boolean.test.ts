import { describe, expect, it } from 'vitest'

import { BooleanSchema } from './boolean.js'

describe('BooleanSchema', () => {
	it.each([
		[
			'true',
			true,
		],
		[
			'false',
			false,
		],
		[
			true,
			true,
		],
		[
			false,
			false,
		],
	] as const)('should parse %j as %j', (input, expected) => {
		expect(BooleanSchema.parse(input)).toBe(expected)
	})

	it.each([
		undefined,
		'',
	])('A6: accepts %j as absent', (input) => {
		expect(BooleanSchema.parse(input)).toBeUndefined()
	})

	it.each([
		'TRUE',
		'1',
		1,
		null,
	])('should reject unsupported value %j', (input) => {
		expect(BooleanSchema.safeParse(input).success).toBe(false)
	})
})

describe('BooleanSchema input hygiene (A5)', () => {
	it.each([
		'   ',
		'\t',
	])('A5: reads blank %j as absent', (input) => {
		expect(BooleanSchema.parse(input)).toBeUndefined()
	})

	it('A5: trims a padded value', () => {
		expect(BooleanSchema.parse(' true ')).toBe(true)
		expect(BooleanSchema.parse(' false')).toBe(false)
	})

	it('A5: rejects input over 16 characters with boolean_too_long', () => {
		const result = BooleanSchema.safeParse('x'.repeat(5000))

		expect(result.success).toBe(false)
		expect(result.error?.issues).toHaveLength(1)
		expect(result.error?.issues[0]).toMatchObject({
			params: {
				code: 'boolean_too_long',
				max: 16,
			},
		})
	})
})
