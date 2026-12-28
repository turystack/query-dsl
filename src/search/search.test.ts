import { describe, expect, it } from 'vitest'

import { SearchSchema, searchToQuery } from './search.js'

const CustomerSearchSchema = SearchSchema({
	fields: [
		'name',
		'email',
	],
})

const issueParams = (
	schema: typeof CustomerSearchSchema,
	input: Record<string, unknown>,
) => {
	const result = schema.safeParse(input)
	return result.success
		? undefined
		: (
				result.error.issues[0] as {
					params?: Record<string, unknown>
				}
			).params
}

describe('SearchSchema', () => {
	it.each([
		[
			'ana',
			'contains',
			'ana',
		],
		[
			'ana*',
			'starts_with',
			'ana',
		],
		[
			'=ana',
			'exact',
			'ana',
		],
		[
			'=ana*',
			'exact',
			'ana*',
		],
		[
			'  ana silva  ',
			'contains',
			'ana silva',
		],
	] as const)('should parse %j as %s', (search, mode, term) => {
		expect(
			CustomerSearchSchema.parse({
				search,
			}),
		).toEqual({
			fields: [
				'name',
				'email',
			],
			mode,
			term,
		})
	})

	it('should narrow to one declared field with search_in', () => {
		expect(
			CustomerSearchSchema.parse({
				search: 'ana@',
				search_in: 'email',
			}),
		).toEqual({
			fields: [
				'email',
			],
			mode: 'contains',
			term: 'ana@',
		})
	})

	it.each([
		{},
		{
			search: '',
		},
		{
			search: '   ',
		},
		{
			search_in: 'email',
		},
	])('A5: treats %j as no search', (input) => {
		expect(CustomerSearchSchema.parse(input)).toBeUndefined()
	})

	it('A5: rejects a 5000-character search with search_too_long', () => {
		expect(
			issueParams(CustomerSearchSchema, {
				search: 'a'.repeat(5000),
			}),
		).toEqual({
			code: 'search_too_long',
			max: 100,
		})
		expect(
			CustomerSearchSchema.safeParse({
				search: ` ${'a'.repeat(100)} `,
			}).success,
		).toBe(true)
	})

	it.each([
		'=',
		'*',
		' * ',
		'= ',
	])('should reject %j with search_empty_term', (search) => {
		expect(
			issueParams(CustomerSearchSchema, {
				search,
			}),
		).toEqual({
			code: 'search_empty_term',
		})
	})

	it('should reject a field outside the declared ones', () => {
		expect(
			issueParams(CustomerSearchSchema, {
				search: 'ana',
				search_in: 'password',
			}),
		).toEqual({
			allowed: [
				'name',
				'email',
			],
			code: 'search_invalid_field',
		})
	})

	it('should attach each issue to the param that caused it', () => {
		const paths = [
			{
				search: 'a'.repeat(101),
			},
			{
				search: 'ana',
				search_in: 'password',
			},
		].map(
			(input) => CustomerSearchSchema.safeParse(input).error?.issues[0].path,
		)

		expect(paths).toEqual([
			[
				'search',
			],
			[
				'search_in',
			],
		])
	})

	it('should reject a mode the endpoint does not allow', () => {
		const schema = SearchSchema({
			fields: [
				'document',
			],
			maxLength: 20,
			modes: [
				'exact',
			],
		})

		expect(
			schema.parse({
				search: '=123',
			}),
		).toEqual({
			fields: [
				'document',
			],
			mode: 'exact',
			term: '123',
		})
		expect(
			issueParams(schema as unknown as typeof CustomerSearchSchema, {
				search: '123*',
			}),
		).toEqual({
			allowed: [
				'exact',
			],
			code: 'search_mode_not_allowed',
		})
	})

	it.each([
		{
			fields: [
				'name',
				'email',
			],
			mode: 'contains',
			term: 'ana',
		},
		{
			fields: [
				'email',
			],
			mode: 'starts_with',
			term: 'ana',
		},
		{
			fields: [
				'name',
				'email',
			],
			mode: 'exact',
			term: '=ana*',
		},
	] as const)('should round-trip %j', (search) => {
		const params = searchToQuery(search, [
			'name',
			'email',
		])

		expect(CustomerSearchSchema.parse(params)).toEqual(search)
	})

	it('should serialize no params for an absent search', () => {
		expect(
			searchToQuery(undefined, [
				'name',
			]),
		).toEqual({})
	})
})
