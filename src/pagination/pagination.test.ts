import { describe, expect, it } from 'vitest'
import z from 'zod'

import * as publicApi from '@/index.js'

import {
	CursorPaginatedResponseSchema,
	CursorPaginationMetaSchema,
	CursorPaginationSchema,
	maxCursorLength,
	maxIntegerParameterLength,
	PagePaginatedResponseSchema,
	PagePaginationMetaSchema,
	PagePaginationSchema,
	PaginatedResponseSchema,
	PaginationMetaSchema,
	PaginationSchema,
} from './pagination.js'

const issueCode = (schema: z.ZodType, input: unknown) => {
	const result = schema.safeParse(input)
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

describe('PagePaginationSchema', () => {
	it('applies defaults', () => {
		expect(PagePaginationSchema().parse({})).toEqual({
			limit: 10,
			mode: 'page',
			page: 1,
		})
	})

	it('coerces query-string numbers', () => {
		expect(
			PagePaginationSchema().parse({
				limit: '25',
				page: '3',
			}),
		).toEqual({
			limit: 25,
			mode: 'page',
			page: 3,
		})
	})

	it('caps limit at 100 by default and rejects page below 1', () => {
		expect(
			PagePaginationSchema().safeParse({
				limit: '101',
			}).success,
		).toBe(false)
		expect(
			PagePaginationSchema().safeParse({
				page: '0',
			}).success,
		).toBe(false)
	})

	it('rejects fractional, non-numeric and non-decimal limit or page', () => {
		for (const input of [
			{
				limit: '2.5',
			},
			{
				page: '1.5',
			},
			{
				limit: 'ten',
			},
			{
				limit: '0x10',
			},
			{
				limit: '1e1',
			},
			{
				page: ' 2.5 ',
			},
			{
				limit: '- 2',
			},
			{
				limit: 2.5,
			},
			{
				page: '1e3',
			},
			{
				page: '-1',
			},
			{
				page: 1.5,
			},
		]) {
			const issues = PagePaginationSchema().safeParse(input).error?.issues

			// One query-dsl code on the param, never zod's `invalid_union`.
			expect(issues).toHaveLength(1)
			expect(issues?.[0]).toMatchObject({
				params: {
					code: 'pagination_integer_invalid',
				},
				path: Object.keys(input),
			})
		}
	})

	it('treats blank limit and page as absent and accepts parsed numbers', () => {
		expect(
			PagePaginationSchema().parse({
				limit: '',
				page: '',
			}),
		).toEqual({
			limit: 10,
			mode: 'page',
			page: 1,
		})
		expect(
			PagePaginationSchema().parse({
				limit: 20,
				page: 2,
			}),
		).toMatchObject({
			limit: 20,
			page: 2,
		})
	})

	it('trims limit and page before the digits-only check', () => {
		expect(
			PagePaginationSchema().parse({
				limit: ' 25 ',
				page: '\t2 ',
			}),
		).toEqual({
			limit: 25,
			mode: 'page',
			page: 2,
		})
	})

	it('treats whitespace-only limit and page as absent, so the defaults apply', () => {
		expect(
			PagePaginationSchema().parse({
				limit: '   ',
				page: ' ',
			}),
		).toEqual({
			limit: 10,
			mode: 'page',
			page: 1,
		})
		expect(
			PaginationSchema().parse({
				next_cursor: 'abc',
				page: '  ',
			}),
		).toMatchObject({
			mode: 'cursor',
		})
	})

	it('caps the trimmed limit and page text at maxIntegerParameterLength', () => {
		const long = '0'.repeat(maxIntegerParameterLength)

		expect(
			PagePaginationSchema().parse({
				page: ` ${long.slice(1)}2 `,
			}),
		).toMatchObject({
			page: 2,
		})
		expect(
			issueCode(PagePaginationSchema(), {
				page: `${long}2`,
			}),
		).toBe('pagination_integer_too_long')
		expect(
			PagePaginationSchema().safeParse({
				limit: '9'.repeat(100000),
			}).error?.issues[0],
		).toMatchObject({
			params: {
				code: 'pagination_integer_too_long',
				max: maxIntegerParameterLength,
			},
			path: [
				'limit',
			],
		})
	})

	it('caps page so the offset stays a safe integer', () => {
		expect(
			PagePaginationSchema().safeParse({
				page: String(Number.MAX_SAFE_INTEGER),
			}).success,
		).toBe(false)
	})

	it('applies per-endpoint limits', () => {
		const schema = PagePaginationSchema({
			defaultLimit: 25,
			maxLimit: 50,
		})

		expect(schema.parse({})).toMatchObject({
			limit: 25,
		})
		expect(
			schema.safeParse({
				limit: '51',
			}).success,
		).toBe(false)
		expect(
			schema.parse({
				limit: '50',
			}),
		).toMatchObject({
			limit: 50,
		})
	})

	it('refuses a default limit above the max at declaration', () => {
		expect(() =>
			PagePaginationSchema({
				defaultLimit: 200,
			}),
		).toThrow(/defaultLimit/)
		expect(() =>
			PaginationSchema({
				defaultLimit: 0,
			}),
		).toThrow(/defaultLimit/)
	})
})

describe('CursorPaginationSchema', () => {
	it('accepts an absent cursor and defaults limit', () => {
		expect(CursorPaginationSchema().parse({})).toEqual({
			limit: 10,
			mode: 'cursor',
		})
	})

	it('reads next_cursor and previous_cursor as directions', () => {
		expect(
			CursorPaginationSchema().parse({
				next_cursor: '123',
			}),
		).toEqual({
			cursor: {
				direction: 'next',
				value: '123',
			},
			limit: 10,
			mode: 'cursor',
		})
		expect(
			CursorPaginationSchema().parse({
				previous_cursor: '99',
			}),
		).toMatchObject({
			cursor: {
				direction: 'previous',
				value: '99',
			},
		})
	})

	it('rejects both cursors at once', () => {
		expect(
			issueCode(CursorPaginationSchema(), {
				next_cursor: 'a',
				previous_cursor: 'b',
			}),
		).toBe('pagination_conflicting_cursors')
	})

	it('describes each cursor by its own direction', () => {
		const { shape } = CursorPaginationSchema().in

		expect(shape.next_cursor.meta()?.description).toMatch(/next/)
		expect(shape.previous_cursor.meta()?.description).toMatch(/previous/)
	})
})

describe('CursorPaginationMetaSchema', () => {
	it('defaults has_more to false and returns both cursors', () => {
		expect(
			CursorPaginationMetaSchema.parse({
				limit: 10,
			}),
		).toEqual({
			has_more: false,
			limit: 10,
		})
		expect(
			CursorPaginationMetaSchema.parse({
				has_more: true,
				limit: 10,
				next_cursor: 'n',
				previous_cursor: 'p',
			}),
		).toEqual({
			has_more: true,
			limit: 10,
			next_cursor: 'n',
			previous_cursor: 'p',
		})
	})

	it('speaks snake_case on the wire', () => {
		expect(Object.keys(CursorPaginationMetaSchema.shape).sort()).toEqual([
			'has_more',
			'limit',
			'next_cursor',
			'previous_cursor',
		])
		expect(Object.keys(PagePaginationMetaSchema.shape).sort()).toEqual([
			'limit',
			'page',
			'total_items',
			'total_pages',
		])
	})
})

describe('PaginationSchema', () => {
	it('resolves to page mode with defaults when nothing is sent', () => {
		expect(PaginationSchema().parse({})).toEqual({
			limit: 10,
			mode: 'page',
			page: 1,
		})
	})

	it('resolves to page mode when page is sent', () => {
		expect(
			PaginationSchema().parse({
				limit: '25',
				page: '3',
			}),
		).toEqual({
			limit: 25,
			mode: 'page',
			page: 3,
		})
	})

	it('resolves to cursor mode when a cursor is sent', () => {
		expect(
			PaginationSchema().parse({
				next_cursor: 'abc',
			}),
		).toEqual({
			cursor: {
				direction: 'next',
				value: 'abc',
			},
			limit: 10,
			mode: 'cursor',
		})
	})

	it('resolves to cursor mode with previous_cursor', () => {
		expect(
			PaginationSchema().parse({
				previous_cursor: 'xyz',
			}),
		).toMatchObject({
			cursor: {
				direction: 'previous',
				value: 'xyz',
			},
			mode: 'cursor',
		})
	})

	it('treats a blank cursor as absent', () => {
		expect(
			PaginationSchema().parse({
				next_cursor: '',
				page: '2',
			}),
		).toEqual({
			limit: 10,
			mode: 'page',
			page: 2,
		})
	})

	it('A5: treats a whitespace-only cursor as absent, and keeps a real one untrimmed', () => {
		expect(
			PaginationSchema().parse({
				next_cursor: '   ',
				page: '2',
			}),
		).toEqual({
			limit: 10,
			mode: 'page',
			page: 2,
		})
		expect(
			CursorPaginationSchema().parse({
				previous_cursor: ' abc',
			}),
		).toEqual({
			cursor: {
				direction: 'previous',
				value: ' abc',
			},
			limit: 10,
			mode: 'cursor',
		})
	})

	it('caps each cursor at maxCursorLength and never trims it', () => {
		const longest = 'a'.repeat(maxCursorLength)

		expect(
			CursorPaginationSchema().parse({
				next_cursor: longest,
			}).cursor?.value,
		).toBe(longest)
		expect(
			CursorPaginationSchema().parse({
				next_cursor: ` ${longest.slice(2)} `,
			}).cursor?.value,
		).toBe(` ${longest.slice(2)} `)
		for (const key of [
			'next_cursor',
			'previous_cursor',
		]) {
			expect(
				PaginationSchema().safeParse({
					[key]: 'a'.repeat(100000),
				}).error?.issues[0],
			).toMatchObject({
				params: {
					code: 'pagination_cursor_too_long',
					max: maxCursorLength,
				},
				path: [
					key,
				],
			})
		}
		expect(
			issueCode(CursorPaginationSchema(), {
				previous_cursor: `${longest}a`,
			}),
		).toBe('pagination_cursor_too_long')
	})

	it('exports the cap from the package root, for the servers that issue cursors', () => {
		expect(publicApi.maxCursorLength).toBe(maxCursorLength)
		expect(maxCursorLength).toBe(4096)
	})

	it('exports the integer param cap from the package root too', () => {
		expect(publicApi.maxIntegerParameterLength).toBe(maxIntegerParameterLength)
		expect(maxIntegerParameterLength).toBe(32)
	})

	it('rejects mixing page and cursor in the same request', () => {
		expect(
			issueCode(PaginationSchema(), {
				next_cursor: 'abc',
				page: '2',
			}),
		).toBe('pagination_mixed_modes')
	})

	it('attaches mode issues to a param', () => {
		expect(
			PaginationSchema().safeParse({
				next_cursor: 'a',
				page: '2',
			}).error?.issues[0].path,
		).toEqual([
			'page',
		])
	})

	it('rejects both cursors at once', () => {
		expect(
			issueCode(PaginationSchema(), {
				next_cursor: 'a',
				previous_cursor: 'b',
			}),
		).toBe('pagination_conflicting_cursors')
	})

	it('ignores the old camelCase params', () => {
		expect(
			PaginationSchema().parse({
				nextCursor: 'abc',
			}),
		).toEqual({
			limit: 10,
			mode: 'page',
			page: 1,
		})
	})
})

describe('PaginatedResponseSchema', () => {
	const ItemSchema = z.object({
		id: z.string(),
	})

	it('accepts a page-mode meta', () => {
		const parsed = PaginatedResponseSchema(ItemSchema).parse({
			data: [],
			meta: {
				limit: 10,
				mode: 'page',
				page: 1,
				total_items: 0,
				total_pages: 0,
			},
		})

		expect(parsed.meta.mode).toBe('page')
	})

	it('accepts a cursor-mode meta with both cursors', () => {
		const parsed = PaginatedResponseSchema(ItemSchema).parse({
			data: [],
			meta: {
				has_more: true,
				limit: 10,
				mode: 'cursor',
				next_cursor: 'abc',
				previous_cursor: 'xyz',
			},
		})

		expect(parsed.meta).toMatchObject({
			mode: 'cursor',
			next_cursor: 'abc',
			previous_cursor: 'xyz',
		})
	})

	it('names its meta PaginationMeta, one definition for every envelope', () => {
		const envelope = PaginatedResponseSchema(ItemSchema)
		const jsonSchema = z.toJSONSchema(envelope) as {
			$defs?: Record<
				string,
				{
					oneOf?: unknown[]
				}
			>
			properties?: Record<string, unknown>
		}

		expect(z.globalRegistry.get(PaginationMetaSchema)?.id).toBe(
			'PaginationMeta',
		)
		expect(envelope.shape.meta).toBe(PaginationMetaSchema)
		expect(jsonSchema.properties?.meta).toEqual({
			$ref: '#/$defs/PaginationMeta',
		})
		expect(jsonSchema.$defs?.PaginationMeta?.oneOf).toHaveLength(2)
	})

	it('rejects a meta without mode discriminator', () => {
		expect(() =>
			PaginatedResponseSchema(ItemSchema).parse({
				data: [],
				meta: {
					limit: 10,
					page: 1,
					total_items: 0,
					total_pages: 0,
				},
			}),
		).toThrow()
	})
})

describe('paginated response schemas', () => {
	const ItemSchema = z.object({
		id: z.string(),
	})

	it('validates the page envelope { data, meta }', () => {
		const parsed = PagePaginatedResponseSchema(ItemSchema).parse({
			data: [
				{
					id: 'a1',
				},
			],
			meta: {
				limit: 10,
				page: 1,
				total_items: 1,
				total_pages: 1,
			},
		})

		expect(parsed.data).toHaveLength(1)
		expect(parsed.meta.total_pages).toBe(1)
	})

	it('validates the cursor envelope { data, meta }', () => {
		const parsed = CursorPaginatedResponseSchema(ItemSchema).parse({
			data: [],
			meta: {
				has_more: true,
				limit: 10,
				next_cursor: 'b2',
			},
		})

		expect(parsed.data).toEqual([])
		expect(parsed.meta.has_more).toBe(true)
	})

	it('rejects data items that fail the item schema', () => {
		expect(() =>
			PagePaginatedResponseSchema(ItemSchema).parse({
				data: [
					{
						id: 1,
					},
				],
				meta: {
					limit: 10,
					page: 1,
					total_items: 1,
					total_pages: 1,
				},
			}),
		).toThrow()
	})
})
