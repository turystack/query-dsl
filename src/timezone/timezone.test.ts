import { describe, expect, it } from 'vitest'

import { TimezoneSchema } from './timezone.js'

describe('TimezoneSchema', () => {
	it.each([
		'America/Sao_Paulo',
		'Asia/Tokyo',
		'UTC',
		'Etc/GMT+3',
		'EST5EDT',
		'PST8PDT',
	])('should accept the IANA zone %s', (zone) => {
		expect(TimezoneSchema.safeParse(zone).success).toBe(true)
	})

	it('should canonicalise the zone name', () => {
		expect(TimezoneSchema.parse('america/sao_paulo')).toBe('America/Sao_Paulo')
	})

	it.each([
		undefined,
		'',
	])('should default %j to UTC', (input) => {
		expect(TimezoneSchema.parse(input)).toBe('UTC')
	})

	it.each([
		'Mars/Olympus',
		'-03:00',
		'+0100',
		'America/../Sao_Paulo',
	])('should reject %s with timezone_invalid', (input) => {
		const result = TimezoneSchema.safeParse(input)

		expect(result.success).toBe(false)
		if (!result.success) {
			expect(result.error.issues[0]).toMatchObject({
				params: {
					code: 'timezone_invalid',
				},
			})
		}
	})
})

describe('TimezoneSchema input hygiene (A5)', () => {
	it.each([
		'   ',
		'\t',
	])('A5: defaults blank %j to UTC', (input) => {
		expect(TimezoneSchema.parse(input)).toBe('UTC')
	})

	it('A5: trims a padded value', () => {
		expect(TimezoneSchema.parse(' America/Sao_Paulo ')).toBe(
			'America/Sao_Paulo',
		)
	})

	it('reads a space as the + a URL decoded it from', () => {
		expect(TimezoneSchema.parse('Etc/GMT 3')).toBe('Etc/GMT+3')
	})

	it('A5: rejects input over 64 characters with timezone_too_long', () => {
		const result = TimezoneSchema.safeParse(`America/${'x'.repeat(60)}`)

		expect(result.success).toBe(false)
		expect(result.error?.issues[0]).toMatchObject({
			params: {
				code: 'timezone_too_long',
				max: 64,
			},
		})
	})
})
