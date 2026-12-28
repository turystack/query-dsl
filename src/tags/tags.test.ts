import { describe, expect, it } from 'vitest'

import { TagsSchema, tagsToQuery } from './tags.js'

const issueParams = (schema: ReturnType<typeof TagsSchema>, input: string) => {
	const result = schema.safeParse(input)
	return result.success
		? undefined
		: (
				result.error.issues[0] as {
					params?: Record<string, unknown>
				}
			).params
}

describe('TagsSchema', () => {
	const LabelsSchema = TagsSchema()

	it.each([
		[
			'vip,late',
			{
				operator: 'any',
				values: [
					'vip',
					'late',
				],
			},
		],
		[
			'all:vip, late,vip',
			{
				operator: 'all',
				values: [
					'vip',
					'late',
				],
			},
		],
		[
			'!spam',
			{
				operator: 'none',
				values: [
					'spam',
				],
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
		expect(LabelsSchema.parse(input)).toEqual(expected)
	})

	it.each([
		undefined,
		'',
		'all:',
		'!,',
	])('should parse %j as absent', (input) => {
		expect(LabelsSchema.parse(input)).toBeUndefined()
	})

	it('should enforce the allow-list when one is declared', () => {
		const schema = TagsSchema({
			values: [
				'vip',
				'late',
			],
		})

		expect(schema.parse('all:vip')).toEqual({
			operator: 'all',
			values: [
				'vip',
			],
		})
		expect(issueParams(schema, 'vip,spam')).toMatchObject({
			allowed: [
				'vip',
				'late',
			],
			code: 'tags_invalid_value',
		})
	})

	it.each([
		',!vip',
		',all:vip',
		'empty,',
		'vip,present',
	])(
		'should reject %j, whose items would change meaning on re-parse',
		(input) => {
			expect(issueParams(LabelsSchema, input)).toMatchObject({
				code: 'tags_invalid_value',
			})
		},
	)

	it('should cap tag length and count', () => {
		expect(
			issueParams(
				TagsSchema({
					maxLength: 3,
				}),
				'vip,long',
			),
		).toMatchObject({
			code: 'tags_invalid_value',
			max_length: 3,
		})
		expect(
			issueParams(
				TagsSchema({
					max: 2,
				}),
				'a,b,c',
			),
		).toEqual({
			code: 'tags_too_many',
			max: 2,
		})
	})

	it('should refuse a reserved word in the allow-list', () => {
		expect(() =>
			TagsSchema({
				values: [
					'present',
				],
			}),
		).toThrow(/cannot be an allowed value/)
	})

	it.each([
		{
			operator: 'any',
			values: [
				'vip',
			],
		},
		{
			operator: 'all',
			values: [
				'vip',
				'late',
			],
		},
		{
			operator: 'none',
			values: [
				'spam',
			],
		},
		{
			operator: 'empty',
		},
		{
			operator: 'present',
		},
	] as const)('should round-trip %j', (tags) => {
		expect(LabelsSchema.parse(tagsToQuery(tags))).toEqual(tags)
	})

	it('should serialize nothing for absent or empty tags', () => {
		expect(tagsToQuery(undefined)).toBeUndefined()
		expect(
			tagsToQuery({
				operator: 'all',
				values: [],
			}),
		).toBeUndefined()
	})
})

describe('TagsSchema length cap', () => {
	it('rejects input past twice its longest canonical value with tags_too_long', () => {
		// `all:` plus two 3-character tags and a comma each: 2 * (4 + 2 * 4) = 24.
		expect(
			issueParams(
				TagsSchema({
					max: 2,
					maxLength: 3,
				}),
				'a,'.repeat(13),
			),
		).toEqual({
			code: 'tags_too_long',
			max: 24,
		})
		expect(issueParams(TagsSchema(), 'a,'.repeat(2500))?.code).toBe(
			'tags_too_long',
		)
	})

	it('accepts the longest canonical value', () => {
		expect(
			TagsSchema({
				max: 2,
				maxLength: 3,
			}).safeParse('all:abc,def').success,
		).toBe(true)
	})
})
