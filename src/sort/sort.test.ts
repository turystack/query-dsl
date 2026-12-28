import { describe, expect, it } from 'vitest'

import { SortSchema, sortToQuery } from './sort.js'

const OrderSortSchema = SortSchema(
	[
		'created_at',
		'total',
		'name',
		'status',
	],
	{
		default: [
			{
				direction: 'desc',
				field: 'created_at',
			},
		],
	},
)

const issueParams = (input: string) => {
	const result = OrderSortSchema.safeParse(input)
	return result.success
		? undefined
		: (
				result.error.issues[0] as {
					params?: Record<string, unknown>
				}
			).params
}

describe('SortSchema', () => {
	it.each([
		undefined,
		'',
		' , ',
	])('applies the declared default for %j', (input) => {
		expect(OrderSortSchema.parse(input)).toEqual([
			{
				direction: 'desc',
				field: 'created_at',
			},
		])
	})

	it('should parse a composite JSON:API sort in order', () => {
		expect(OrderSortSchema.parse('-total, name')).toEqual([
			{
				direction: 'desc',
				field: 'total',
			},
			{
				direction: 'asc',
				field: 'name',
			},
		])
	})

	it('should deduplicate a repeated term', () => {
		expect(OrderSortSchema.parse('name,name,-total')).toEqual([
			{
				direction: 'asc',
				field: 'name',
			},
			{
				direction: 'desc',
				field: 'total',
			},
		])
	})

	it('rejects fields outside the allow-list', () => {
		expect(issueParams('-password')).toEqual({
			allowed: [
				'created_at',
				'total',
				'name',
				'status',
			],
			code: 'sort_invalid_field',
		})
		expect(issueParams('-')?.code).toBe('sort_invalid_field')
	})

	it('rejects the same field in both directions', () => {
		expect(issueParams('name,-name')).toEqual({
			code: 'sort_conflicting_direction',
		})
	})

	it('caps the number of terms', () => {
		expect(issueParams('name,total,status,created_at')).toEqual({
			code: 'sort_too_many_fields',
			max: 3,
		})
		expect(
			SortSchema(
				[
					'a',
					'b',
				],
				{
					max: 1,
				},
			).safeParse('a,b').success,
		).toBe(false)
	})

	it('should resolve to no terms without a default', () => {
		expect(
			SortSchema([
				'name',
			]).parse(undefined),
		).toEqual([])
	})

	it('should not share the default between parses', () => {
		const first = OrderSortSchema.parse(undefined)
		first[0].direction = 'asc'

		expect(OrderSortSchema.parse(undefined)[0].direction).toBe('desc')
	})

	it('should expose the grammar in metadata', () => {
		expect(OrderSortSchema.meta()).toMatchObject({
			example: '-created_at',
		})
	})

	it.each([
		'-created_at',
		'name,-total,status',
		'total',
	])('should round-trip %s', (query) => {
		const sort = OrderSortSchema.parse(query)

		expect(sortToQuery(sort)).toBe(query)
		expect(OrderSortSchema.parse(sortToQuery(sort))).toEqual(sort)
	})

	it('should serialize nothing for an empty sort', () => {
		expect(sortToQuery([])).toBeUndefined()
		expect(sortToQuery(undefined)).toBeUndefined()
	})
})

describe('SortSchema length cap', () => {
	it('rejects input past twice its longest canonical value with sort_too_long', () => {
		// `-created_at,-total,-name,-status` is 32 characters.
		expect(issueParams('name,'.repeat(2500))).toEqual({
			code: 'sort_too_long',
			max: 64,
		})
	})

	it('accepts the longest canonical value, padded', () => {
		expect(
			OrderSortSchema.safeParse(' -created_at , -total , -name ').success,
		).toBe(true)
	})

	it('A5: reads a whitespace-only sort as absent', () => {
		expect(OrderSortSchema.parse('   ')).toEqual([
			{
				direction: 'desc',
				field: 'created_at',
			},
		])
	})
})
