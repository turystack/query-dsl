import { describe, expect, it } from 'vitest'
import type z from 'zod'

import {
	BooleanSchema,
	DateRangeSchema,
	IdsSchema,
	ListSchema,
	MoneyRangeSchema,
	PagePaginationSchema,
	PaginationSchema,
	RangeSchema,
	SearchSchema,
	SortSchema,
	TagsSchema,
	TimezoneSchema,
} from '@/index.js'

import type { QueryIssueCode } from './issue.js'

/** The wire shape every code keeps: snake_case, lowercase, starts with a letter. */
const SNAKE_CASE = /^[a-z][a-z0-9_]*$/

const isSnakeCase = (code: string) => SNAKE_CASE.test(code)

/**
 * Every code the package can write. `satisfies` makes the list exhaustive: a
 * code added to `QueryIssueCode` and left out here, or listed here and gone
 * from the type, fails the typecheck.
 */
const CODES = {
	boolean_too_long: true,
	date_invalid: true,
	date_range_conflicting_bounds: true,
	date_range_duplicated_operator: true,
	date_range_empty: true,
	date_range_invalid_format: true,
	date_range_too_long: true,
	ids_invalid_value: true,
	ids_too_long: true,
	ids_too_many: true,
	ids_wrong_prefix: true,
	list_invalid_value: true,
	list_too_long: true,
	money_range_conflicting_bounds: true,
	money_range_duplicated_operator: true,
	money_range_empty: true,
	money_range_invalid_format: true,
	money_range_too_long: true,
	pagination_conflicting_cursors: true,
	pagination_cursor_too_long: true,
	pagination_integer_invalid: true,
	pagination_integer_too_long: true,
	pagination_mixed_modes: true,
	range_conflicting_bounds: true,
	range_duplicated_operator: true,
	range_empty: true,
	range_invalid_format: true,
	range_too_long: true,
	search_empty_term: true,
	search_invalid_field: true,
	search_mode_not_allowed: true,
	search_too_long: true,
	sort_conflicting_direction: true,
	sort_invalid_field: true,
	sort_too_long: true,
	sort_too_many_fields: true,
	tags_invalid_value: true,
	tags_too_long: true,
	tags_too_many: true,
	timezone_invalid: true,
	timezone_too_long: true,
} as const satisfies Record<QueryIssueCode, true>

const emittedCodes = (schema: z.ZodType, input: unknown) => {
	const result = schema.safeParse(input)
	return result.success
		? []
		: result.error.issues.map(
				(issue) =>
					(
						issue as {
							params?: {
								code?: string
							}
						}
					).params?.code,
			)
}

describe('QueryIssueCode', () => {
	it('lists 41 codes, every one snake_case', () => {
		const codes = Object.keys(CODES)

		expect(codes.filter((code) => !isSnakeCase(code))).toEqual([])
		expect(codes).toHaveLength(41)
	})

	it('rejects a code that is not snake_case (negative control)', () => {
		expect(
			[
				'paginationIntegerInvalid',
				'Range_empty',
				'range-empty',
				'1range',
				'_range',
				'',
			].filter(isSnakeCase),
		).toEqual([])
	})

	it.each([
		[
			'boolean',
			BooleanSchema,
			'x'.repeat(100),
		],
		[
			'range',
			RangeSchema,
			'>5;<3',
		],
		[
			'money range',
			MoneyRangeSchema,
			'>=1;>=2',
		],
		[
			'date range',
			DateRangeSchema,
			'>=2026-02-30',
		],
		[
			'date range format',
			DateRangeSchema,
			'yesterday',
		],
		[
			'timezone',
			TimezoneSchema,
			'Mars/Olympus',
		],
		[
			'sort',
			SortSchema([
				'name',
			]),
			'-secret',
		],
		[
			'ids',
			IdsSchema(),
			'42',
		],
		[
			'ids of another table',
			IdsSchema({
				prefix: 'usr',
			}),
			'org_00VdDB0dsU6VR8YL7XH7stf4',
		],
		[
			'tags',
			TagsSchema({
				maxLength: 3,
			}),
			'vip,long',
		],
		[
			'list',
			ListSchema([
				'active',
			]),
			'gone',
		],
		[
			'search',
			SearchSchema({
				fields: [
					'name',
				],
			}),
			{
				search: 'ana',
				search_in: 'password',
			},
		],
		[
			'page pagination',
			PagePaginationSchema(),
			{
				limit: 'abc',
			},
		],
		[
			'pagination modes',
			PaginationSchema(),
			{
				next_cursor: 'abc',
				page: '2',
			},
		],
	] as const)(
		'a refused %s writes a known snake_case code',
		(_name, schema, input) => {
			const codes = emittedCodes(schema as z.ZodType, input)

			expect(codes.length).toBeGreaterThan(0)
			for (const code of codes) {
				expect(code).toBeDefined()
				expect(isSnakeCase(code ?? ''), code).toBe(true)
				expect(Object.keys(CODES), code).toContain(code)
			}
		},
	)
})

/** Every key of every issue's `params` a refused parse writes. */
const emittedParamKeys = (schema: z.ZodType, input: unknown): string[] => {
	const result = schema.safeParse(input)

	return result.success
		? []
		: result.error.issues.flatMap((issue) =>
				Object.keys(
					(
						issue as {
							params?: Record<string, unknown>
						}
					).params ?? {},
				),
			)
}

describe('issue params', () => {
	// Every refusal whose issue carries parameters beyond `code`, parsed for real.
	const CASES = [
		[
			'free-form tag too long',
			TagsSchema({
				maxLength: 3,
			}),
			'vip,long',
		],
		[
			'tag outside the set',
			TagsSchema({
				values: [
					'vip',
				],
			}),
			'gone',
		],
		[
			'too many tags',
			TagsSchema({
				max: 1,
			}),
			'a,b',
		],
		[
			'tag list too long',
			TagsSchema(),
			'a,'.repeat(2500),
		],
		[
			'too many ids',
			IdsSchema({
				max: 1,
			}),
			'org_00VdDB0dsU6VR8YL7XH7stf4,org_0LmC4yR0b8Le3Qr9SuA2wZx5',
		],
		[
			'id of another table',
			IdsSchema({
				prefix: 'usr',
			}),
			'org_00VdDB0dsU6VR8YL7XH7stf4',
		],
		[
			'id list too long',
			IdsSchema({
				max: 1,
			}),
			'x'.repeat(500),
		],
		[
			'value outside the list',
			ListSchema([
				'active',
			]),
			'gone',
		],
		[
			'sort field outside the list',
			SortSchema([
				'name',
			]),
			'-secret',
		],
		[
			'too many sort fields',
			SortSchema(
				[
					'name',
					'total',
				],
				{
					max: 1,
				},
			),
			'name,total',
		],
		[
			'search too long',
			SearchSchema({
				fields: [
					'name',
				],
				maxLength: 3,
			}),
			{
				search: 'anabela',
			},
		],
		[
			'search field outside the list',
			SearchSchema({
				fields: [
					'name',
				],
			}),
			{
				search: 'ana',
				search_in: 'password',
			},
		],
		[
			'boolean too long',
			BooleanSchema,
			'x'.repeat(100),
		],
		[
			'timezone too long',
			TimezoneSchema,
			'x'.repeat(500),
		],
	] as const

	it('rejects a camelCase key (negative control)', () => {
		expect(
			[
				'maxLength',
				'Max',
				'max-length',
				'_max',
			].filter(isSnakeCase),
		).toEqual([])
		expect(isSnakeCase('max_length')).toBe(true)
	})

	it.each(CASES)(
		'a refused %s writes snake_case params keys',
		(_name, schema, input) => {
			const keys = emittedParamKeys(schema as z.ZodType, input)

			expect(keys).toContain('code')
			expect(keys.filter((key) => !isSnakeCase(key))).toEqual([])
		},
	)

	it('names the tag length limit max_length', () => {
		const keys = CASES.flatMap(([, schema, input]) =>
			emittedParamKeys(schema as z.ZodType, input),
		)

		expect(new Set(keys)).toEqual(
			new Set([
				'allowed',
				'code',
				'expected',
				'max',
				'max_length',
			]),
		)
	})
})
