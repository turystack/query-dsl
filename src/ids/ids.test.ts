import { generateId } from '@turystack/fields/id'
import { describe, expect, expectTypeOf, it } from 'vitest'
import z from 'zod'

import { type Ids, IdsSchema } from './ids.js'

import { listToQuery } from '@/list/list.js'

const A = 'org_00VdDB0dsU6VR8YL7XH7stf4'
const B = 'org_0LmC4yR0b8Le3Qr9SuA2wZx5'
const C = 'org_0LmD5zS1c9Mf4Rs0TvB3xAy6'
const USER = 'usr_00VdDB0dsU6VR8YL7XH7stf4'

const issueParams = (schema: ReturnType<typeof IdsSchema>, input: string) => {
	const result = schema.safeParse(input)
	return result.success
		? undefined
		: (
				result.error.issues[0] as {
					params?: Record<string, unknown>
				}
			).params
}

describe('IdsSchema', () => {
	it('should parse and deduplicate prefixed ids, keeping their case', () => {
		expect(IdsSchema().parse(`${A}, ${B},${B}`)).toEqual({
			operator: 'in',
			values: [
				A,
				B,
			],
		})
		// the body is base62: two ids differing only in case are two ids
		expect(
			IdsSchema().parse(`${A},${A.replace('VdDB', 'vddb')}`),
		).toMatchObject({
			values: [
				A,
				A.replace('VdDB', 'vddb'),
			],
		})
	})

	it('should accept any table without a prefix, only its own with one', () => {
		expect(IdsSchema().parse(`${A},${USER}`)).toEqual({
			operator: 'in',
			values: [
				A,
				USER,
			],
		})
		expect(
			IdsSchema({
				prefix: 'org',
			}).parse(`${A},${B}`),
		).toEqual({
			operator: 'in',
			values: [
				A,
				B,
			],
		})
		expect(
			issueParams(
				IdsSchema({
					prefix: 'org',
				}),
				`${A},${USER}`,
			),
		).toEqual({
			code: 'ids_wrong_prefix',
			expected: 'org',
		})
	})

	it('should accept the ids generateId makes', () => {
		const made = [
			generateId('inv'),
			generateId('inv'),
		]

		expect(
			IdsSchema({
				prefix: 'inv',
			}).parse(made.join(',')),
		).toEqual({
			operator: 'in',
			values: made,
		})
	})

	it('should type the values by the prefix', () => {
		const parsed = IdsSchema({
			prefix: 'org',
		}).parse(A)

		expectTypeOf(parsed).toEqualTypeOf<Ids<'org'> | undefined>()
		expectTypeOf<
			Extract<
				Ids<'org'>,
				{
					operator: 'in'
				}
			>['values']
		>().toEqualTypeOf<`org_${string}`[]>()
		// without a prefix, any table's id: plain strings, as a client holds them
		expectTypeOf<
			Extract<
				NonNullable<ReturnType<ReturnType<typeof IdsSchema>['parse']>>,
				{
					operator: 'in'
				}
			>['values']
		>().toEqualTypeOf<string[]>()
	})

	it('should refuse an invalid prefix at declaration', () => {
		expect(() =>
			IdsSchema({
				prefix: 'Org',
			}),
		).toThrow()
	})

	it('should parse exclusion and presence', () => {
		expect(IdsSchema().parse(`!${C}`)).toEqual({
			operator: 'not_in',
			values: [
				C,
			],
		})
		expect(IdsSchema().parse('empty')).toEqual({
			operator: 'empty',
		})
		expect(IdsSchema().parse(undefined)).toBeUndefined()
	})

	it('should reject values that are not prefixed ids — a UUID included', () => {
		expect(issueParams(IdsSchema(), `${A},42`)).toEqual({
			code: 'ids_invalid_value',
		})
		expect(
			issueParams(
				IdsSchema({
					prefix: 'org',
				}),
				'0f8fad5b-d9cb-469f-a165-70867728950e',
			),
		).toEqual({
			code: 'ids_invalid_value',
		})
		expect(issueParams(IdsSchema(), 'org_short')).toEqual({
			code: 'ids_invalid_value',
		})
	})

	it('should cap the number of ids', () => {
		expect(
			issueParams(
				IdsSchema({
					max: 2,
				}),
				`${A},${B},${C}`,
			),
		).toEqual({
			code: 'ids_too_many',
			max: 2,
		})
		expect(
			IdsSchema({
				max: 2,
			}).safeParse(`${A},${B},${A}`).success,
		).toBe(true)
	})

	it('should default the cap to 100', () => {
		const ids = Array.from(
			{
				length: 101,
			},
			(_, index) => `org_${String(index).padStart(24, '0')}`,
		)

		expect(issueParams(IdsSchema(), ids.join(','))).toMatchObject({
			code: 'ids_too_many',
			max: 100,
		})
	})

	it('should round-trip through listToQuery', () => {
		const ids = {
			operator: 'not_in',
			values: [
				A,
				C,
			],
		} as const

		expect(IdsSchema().parse(listToQuery(ids))).toEqual(ids)
	})
})

describe('IdsSchema length cap', () => {
	it('rejects input past twice its longest canonical value with ids_too_long', () => {
		expect(
			issueParams(
				IdsSchema({
					max: 2,
				}),
				`${A},`.repeat(5),
			),
		).toEqual({
			code: 'ids_too_long',
			max: 122,
		})
		expect(
			issueParams(
				IdsSchema({
					max: 2,
					prefix: 'org',
				}),
				`${A},`.repeat(5),
			),
		).toEqual({
			code: 'ids_too_long',
			max: 118,
		})
		expect(issueParams(IdsSchema(), 'a,'.repeat(5000))?.code).toBe(
			'ids_too_long',
		)
	})

	it('accepts the longest canonical value', () => {
		expect(
			IdsSchema({
				max: 2,
			}).safeParse(` !${A} , ${B} `).success,
		).toBe(true)
	})
})

describe('IdsSchema JSON Schema', () => {
	const documentOf = (schema: z.ZodType) =>
		z.toJSONSchema(schema, {
			io: 'input',
			unrepresentable: 'any',
		}) as {
			description?: string
			example?: string
			format?: string
			pattern?: string
		}

	it('publishes the canonical list as a pattern with the prefix in it, never format uuid', () => {
		const document = documentOf(
			IdsSchema({
				prefix: 'org',
			}),
		)
		const pattern = new RegExp(document.pattern ?? '')

		expect(document.format).toBeUndefined()
		expect(document.pattern).toBe(
			'^(?:empty|present|!?org_[0-9A-Za-z]{24}(?:,org_[0-9A-Za-z]{24})*)$',
		)
		expect(document.example).toBe(`${A},${B}`)
		for (const accepted of [
			A,
			`${A},${B}`,
			`!${A}`,
			'empty',
			'present',
		]) {
			expect(pattern.test(accepted), accepted).toBe(true)
		}
		for (const refused of [
			USER,
			`${A},`,
			'0f8fad5b-d9cb-469f-a165-70867728950e',
		]) {
			expect(pattern.test(refused), refused).toBe(false)
		}
	})

	it('publishes any table id without a prefix, and its example parses', () => {
		const schema = IdsSchema()
		const document = documentOf(schema)
		const pattern = new RegExp(document.pattern ?? '')

		expect(pattern.test(`${A},${USER}`)).toBe(true)
		expect(pattern.test('ORG_00VdDB0dsU6VR8YL7XH7stf4')).toBe(false)
		expect(schema.safeParse(document.example).success).toBe(true)
	})
})
