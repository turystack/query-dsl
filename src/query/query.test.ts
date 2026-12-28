import { describe, expect, it } from 'vitest'
import z from 'zod'

import {
	fromSearchParameters,
	QuerySchema,
	type QueryValue,
	toSearchParameters,
} from './query.js'

import { BooleanSchema } from '@/boolean/boolean.js'
import { DateRangeSchema } from '@/date-range/date-range.js'
import { IdsSchema } from '@/ids/ids.js'
import { ListSchema } from '@/list/list.js'
import { MoneyRangeSchema } from '@/money-range/money-range.js'
import { RangeSchema } from '@/number-range/number-range.js'
import {
	CursorPaginationSchema,
	PaginationSchema,
} from '@/pagination/pagination.js'
import { SearchSchema } from '@/search/search.js'
import { SortSchema } from '@/sort/sort.js'
import { TagsSchema } from '@/tags/tags.js'
import { TimezoneSchema } from '@/timezone/timezone.js'

const ID = 'usr_00VdDB0dsU6VR8YL7XH7stf4'
const ORGANIZATION_ID = 'org_00VdDB0dsU6VR8YL7XH7stf4'

const orderShape = {
	amount: MoneyRangeSchema,
	assignee_id: IdsSchema({
		prefix: 'usr',
	}),
	created_at: DateRangeSchema,
	labels: TagsSchema(),
	organization_id: z.string().optional(),
	pagination: PaginationSchema({
		defaultLimit: 20,
		maxLimit: 50,
	}),
	paid: BooleanSchema,
	quantity: RangeSchema,
	search: SearchSchema({
		fields: [
			'number',
			'customer_email',
		],
	}),
	sort: SortSchema(
		[
			'created_at',
			'amount',
		],
		{
			default: [
				{
					direction: 'desc',
					field: 'created_at',
				},
			],
		},
	),
	status: ListSchema([
		'pending',
		'paid',
		'cancelled',
	]),
	tz: TimezoneSchema,
}

type OrderQuery = QueryValue<typeof orderShape>

const emptyQuery: OrderQuery = {
	amount: undefined,
	assignee_id: undefined,
	created_at: undefined,
	labels: undefined,
	organization_id: undefined,
	pagination: {
		limit: 20,
		mode: 'page',
		page: 1,
	},
	paid: undefined,
	quantity: undefined,
	search: undefined,
	sort: [
		{
			direction: 'desc',
			field: 'created_at',
		},
	],
	status: undefined,
	tz: 'UTC',
}

const roundTrip = (value: OrderQuery) =>
	fromSearchParameters(orderShape, toSearchParameters(orderShape, value))

describe('QuerySchema', () => {
	it('should read flat params and nest groups under their key', () => {
		expect(
			QuerySchema(orderShape).parse({
				limit: '10',
				page: '2',
				search: 'ana*',
				search_in: 'customer_email',
				status: '!cancelled',
			}),
		).toEqual({
			...emptyQuery,
			pagination: {
				limit: 10,
				mode: 'page',
				page: 2,
			},
			search: {
				fields: [
					'customer_email',
				],
				mode: 'starts_with',
				term: 'ana',
			},
			status: {
				operator: 'not_in',
				values: [
					'cancelled',
				],
			},
		})
	})

	it('should apply every default when nothing is sent', () => {
		expect(QuerySchema(orderShape).parse({})).toEqual(emptyQuery)
	})

	it('should surface a field issue under its param name', () => {
		const result = QuerySchema(orderShape).safeParse({
			limit: '51',
			status: 'archived',
		})

		expect(result.success).toBe(false)
		if (!result.success) {
			expect(result.error.issues.map((issue) => issue.path)).toEqual([
				[
					'limit',
				],
				[
					'status',
				],
			])
		}
	})

	it('should surface a group issue with its stable code', () => {
		const result = QuerySchema(orderShape).safeParse({
			next_cursor: 'abc',
			page: '2',
		})

		expect(result.success).toBe(false)
		if (!result.success) {
			expect(result.error.issues[0]).toMatchObject({
				params: {
					code: 'pagination_mixed_modes',
				},
			})
		}
	})

	it('should document the flat params for OpenAPI', () => {
		const jsonSchema = z.toJSONSchema(QuerySchema(orderShape), {
			io: 'input',
		}) as {
			properties: Record<string, unknown>
		}

		expect(Object.keys(jsonSchema.properties).sort()).toEqual([
			'amount',
			'assignee_id',
			'created_at',
			'labels',
			'limit',
			'next_cursor',
			'organization_id',
			'page',
			'paid',
			'previous_cursor',
			'quantity',
			'search',
			'search_in',
			'sort',
			'status',
			'tz',
		])
	})

	it('should refuse a wrapped group schema instead of dropping its params', () => {
		expect(() =>
			QuerySchema({
				pagination: PaginationSchema().optional(),
			}),
		).toThrow(/wraps a group schema/)
		expect(() =>
			QuerySchema({
				search: SearchSchema({
					fields: [
						'name',
					],
				}).optional(),
			}),
		).toThrow(/wraps a group schema/)
	})

	it('should refuse two schemas claiming the same param', () => {
		expect(() =>
			QuerySchema({
				limit: z.string().optional(),
				pagination: PaginationSchema(),
			}),
		).toThrow(/"limit" is declared twice/)
	})
})

describe('toSearchParameters / fromSearchParameters', () => {
	it('should write nothing for an all-default query', () => {
		expect(toSearchParameters(orderShape, emptyQuery).toString()).toBe('')
	})

	it('should write params in shape order with URL encoding', () => {
		const params = toSearchParameters(orderShape, {
			amount: {
				greaterThanOrEqual: 1000,
				operator: 'range',
			},
			pagination: {
				limit: 50,
				mode: 'page',
				page: 3,
			},
			status: {
				operator: 'not_in',
				values: [
					'cancelled',
				],
			},
			tz: 'America/Sao_Paulo',
		})

		expect(params.toString()).toBe(
			'amount=%3E%3D1000&limit=50&page=3&status=%21cancelled&tz=America%2FSao_Paulo',
		)
	})

	it.each<
		[
			string,
			Partial<OrderQuery>,
		]
	>([
		[
			'list',
			{
				status: {
					operator: 'in',
					values: [
						'pending',
						'paid',
					],
				},
			},
		],
		[
			'list exclusion',
			{
				status: {
					operator: 'not_in',
					values: [
						'cancelled',
					],
				},
			},
		],
		[
			'list presence',
			{
				status: {
					operator: 'present',
				},
			},
		],
		[
			'ids',
			{
				assignee_id: {
					operator: 'in',
					values: [
						ID,
					],
				},
			},
		],
		[
			'ids empty',
			{
				assignee_id: {
					operator: 'empty',
				},
			},
		],
		[
			'tags all',
			{
				labels: {
					operator: 'all',
					values: [
						'vip',
						'late',
					],
				},
			},
		],
		[
			'tags none',
			{
				labels: {
					operator: 'none',
					values: [
						'spam',
					],
				},
			},
		],
		[
			'number range',
			{
				quantity: {
					greaterThan: 1.5,
					lessThanOrEqual: 10,
					operator: 'range',
				},
			},
		],
		[
			'number equal',
			{
				quantity: {
					operator: 'equal',
					value: 3,
				},
			},
		],
		[
			'money range',
			{
				amount: {
					greaterThanOrEqual: 1000,
					lessThan: 5000,
					operator: 'range',
				},
			},
		],
		[
			'relative date range',
			{
				created_at: {
					greaterThanOrEqual: {
						kind: 'relative',
						round: 'd',
						shift: {
							amount: -30,
							unit: 'd',
						},
					},
					operator: 'range',
				},
				tz: 'America/Sao_Paulo',
			},
		],
		[
			'absolute date range',
			{
				created_at: {
					greaterThanOrEqual: {
						at: new Date('2026-07-18T10:00:00.000Z'),
						kind: 'instant',
					},
					lessThanOrEqual: {
						date: '2026-12-31',
						kind: 'date',
					},
					operator: 'range',
				},
			},
		],
		[
			'date presence',
			{
				created_at: {
					operator: 'empty',
				},
			},
		],
		[
			'boolean',
			{
				paid: false,
			},
		],
		[
			'search contains on every field',
			{
				search: {
					fields: [
						'number',
						'customer_email',
					],
					mode: 'contains',
					term: 'ana silva',
				},
			},
		],
		[
			'search exact on one field',
			{
				search: {
					fields: [
						'customer_email',
					],
					mode: 'exact',
					term: 'ana@x.com',
				},
			},
		],
		[
			'composite sort',
			{
				sort: [
					{
						direction: 'asc',
						field: 'amount',
					},
					{
						direction: 'desc',
						field: 'created_at',
					},
				],
			},
		],
		[
			'page pagination',
			{
				pagination: {
					limit: 50,
					mode: 'page',
					page: 4,
				},
			},
		],
		[
			'cursor pagination',
			{
				pagination: {
					cursor: {
						direction: 'previous',
						value: 'eyJpZCI6MX0=',
					},
					limit: 20,
					mode: 'cursor',
				},
			},
		],
		[
			'plain zod field',
			{
				organization_id: ORGANIZATION_ID,
			},
		],
	])('should round-trip %s', (_, partial) => {
		const value = {
			...emptyQuery,
			...partial,
		}

		expect(roundTrip(value)).toEqual(value)
	})

	it('should round-trip a query that sets every field', () => {
		const value: OrderQuery = {
			amount: {
				operator: 'equal',
				value: 990,
			},
			assignee_id: {
				operator: 'not_in',
				values: [
					ID,
				],
			},
			created_at: {
				greaterThanOrEqual: {
					kind: 'relative',
					round: 'M',
				},
				operator: 'range',
			},
			labels: {
				operator: 'any',
				values: [
					'vip',
				],
			},
			organization_id: ORGANIZATION_ID,
			pagination: {
				cursor: {
					direction: 'next',
					value: 'abc',
				},
				limit: 30,
				mode: 'cursor',
			},
			paid: true,
			quantity: {
				operator: 'present',
			},
			search: {
				fields: [
					'number',
				],
				mode: 'starts_with',
				term: '2026-',
			},
			sort: [
				{
					direction: 'asc',
					field: 'amount',
				},
			],
			status: {
				operator: 'in',
				values: [
					'paid',
				],
			},
			tz: 'Asia/Tokyo',
		}

		expect(roundTrip(value)).toEqual(value)
	})

	it('should accept a query string, URLSearchParams or a record', () => {
		const expected = {
			...emptyQuery,
			paid: true,
		}

		expect(fromSearchParameters(orderShape, '?paid=true')).toEqual(expected)
		expect(
			fromSearchParameters(orderShape, new URLSearchParams('paid=true')),
		).toEqual(expected)
		expect(
			fromSearchParameters(orderShape, {
				paid: 'true',
			}),
		).toEqual(expected)
	})

	it('should reject a param repeated in the URL, as the server does', () => {
		expect(() =>
			fromSearchParameters(orderShape, '?status=paid&status=pending'),
		).toThrow()
		expect(() =>
			fromSearchParameters(orderShape, '?status=paid&status=pending&status=x'),
		).toThrow()
	})

	it('should throw for a structured value outside the lib', () => {
		const shape = {
			meta: z
				.object({
					a: z.string(),
				})
				.optional(),
		}

		expect(() =>
			toSearchParameters(shape, {
				meta: {
					a: 'x',
				},
			}),
		).toThrow(/not a query-dsl schema/)
	})

	it('should write plain primitives and dates with String()', () => {
		const shape = {
			at: z.date().optional(),
			count: z.coerce.number().optional(),
			flag: z.boolean().optional(),
		}

		expect(
			toSearchParameters(shape, {
				at: new Date('2026-01-01T00:00:00.000Z'),
				count: 3,
				flag: false,
			}).toString(),
		).toBe('at=2026-01-01T00%3A00%3A00.000Z&count=3&flag=false')
	})

	it('should omit the default limit of a cursor-only endpoint', () => {
		const shape = {
			pagination: CursorPaginationSchema(),
		}

		expect(
			toSearchParameters(shape, {
				pagination: {
					limit: 10,
					mode: 'cursor',
				},
			}).toString(),
		).toBe('')
		expect(fromSearchParameters(shape, '').pagination).toEqual({
			limit: 10,
			mode: 'cursor',
		})
	})
})
