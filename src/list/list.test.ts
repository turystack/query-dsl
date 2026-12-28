import { describe, expect, it } from 'vitest'

import { ListSchema, listToQuery, queryToList } from './list.js'

const StatusSchema = ListSchema([
	'active',
	'inactive',
	'cancelled',
])

describe('ListSchema', () => {
	it('should trim, remove empty items, and deduplicate values', () => {
		expect(StatusSchema.parse(' active, inactive,active, ')).toEqual({
			operator: 'in',
			values: [
				'active',
				'inactive',
			],
		})
	})

	it('should parse an exclusion list', () => {
		expect(StatusSchema.parse('!cancelled')).toEqual({
			operator: 'not_in',
			values: [
				'cancelled',
			],
		})
		expect(StatusSchema.parse(' !cancelled, inactive')).toEqual({
			operator: 'not_in',
			values: [
				'cancelled',
				'inactive',
			],
		})
	})

	it.each([
		'empty',
		'present',
	] as const)('should parse the presence word %s', (word) => {
		expect(StatusSchema.parse(word)).toEqual({
			operator: word,
		})
	})

	it.each([
		undefined,
		'',
		'   ',
		',,,',
		'!',
	])('should parse %j as absent', (input) => {
		expect(StatusSchema.parse(input)).toBeUndefined()
	})

	it.each([
		'active,archived',
		'!archived',
		'active,!inactive',
	])('should reject %s with list_invalid_value', (input) => {
		const result = StatusSchema.safeParse(input)

		expect(result.success).toBe(false)
		if (!result.success) {
			expect(result.error.issues[0]).toMatchObject({
				params: {
					allowed: [
						'active',
						'inactive',
						'cancelled',
					],
					code: 'list_invalid_value',
				},
			})
		}
	})

	it('should refuse a reserved word in the allow-list', () => {
		expect(() =>
			ListSchema([
				'open',
				'empty',
			]),
		).toThrow(/cannot be an allowed value/)
	})

	it.each([
		{
			operator: 'in',
			values: [
				'active',
				'inactive',
			],
		},
		{
			operator: 'not_in',
			values: [
				'cancelled',
			],
		},
		{
			operator: 'empty',
		},
		{
			operator: 'present',
		},
	] as const)('should round-trip %j', (list) => {
		expect(StatusSchema.parse(listToQuery(list))).toEqual(list)
	})

	it.each([
		'!active',
		'a,b',
		' padded',
		'',
	])('should refuse the allowed value %j at declaration', (value) => {
		expect(() =>
			ListSchema([
				'open',
				value,
			]),
		).toThrow(/cannot be an allowed value/)
	})

	it('should not let the lightweight parser smuggle a prefix in', () => {
		expect(queryToList(',!a')).toBeUndefined()
		expect(queryToList('a,empty')).toBeUndefined()
	})

	it('should keep lightweight helpers symmetric', () => {
		const list = queryToList<'active' | 'inactive'>(' active,,inactive,active ')

		expect(list).toEqual({
			operator: 'in',
			values: [
				'active',
				'inactive',
			],
		})
		expect(listToQuery(list)).toBe('active,inactive')
		expect(queryToList('!a')).toEqual({
			operator: 'not_in',
			values: [
				'a',
			],
		})
		expect(queryToList('empty')).toEqual({
			operator: 'empty',
		})
		expect(queryToList(null)).toBeUndefined()
		expect(listToQuery(undefined)).toBeUndefined()
		expect(
			listToQuery({
				operator: 'in',
				values: [],
			}),
		).toBeUndefined()
	})
})

describe('ListSchema length cap', () => {
	const issue = (input: string) =>
		(
			StatusSchema.safeParse(input).error?.issues[0] as
				| {
						params?: Record<string, unknown>
				  }
				| undefined
		)?.params

	it('rejects input past twice its longest canonical value with list_too_long', () => {
		// `!active,inactive,cancelled` is 26 characters.
		expect(issue('a,'.repeat(2500))).toEqual({
			code: 'list_too_long',
			max: 52,
		})
		expect(issue(` ${'active,'.repeat(8)} `)?.code).toBe('list_too_long')
	})

	it('accepts the longest canonical value, padded and repeated', () => {
		expect(
			StatusSchema.safeParse(' ! active , inactive , cancelled , active ')
				.success,
		).toBe(true)
	})
})
