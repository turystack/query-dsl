import z from 'zod'

import { pushIssue } from '@/shared/issue.js'
import { registerGroup } from '@/shared/registry.js'
import { exceedsMaxLength, trimQuery } from '@/shared/text.js'

export type PaginationOptions = {
	/** `limit` when the client sends none. Defaults to 10. */
	defaultLimit?: number
	/** Largest `limit` the endpoint serves. Defaults to 100. */
	maxLimit?: number
}

const defaultLimit = 10
const defaultMaxLimit = 100

const resolveOptions = (options: PaginationOptions | undefined) => {
	const limits = {
		defaultLimit: options?.defaultLimit ?? defaultLimit,
		maxLimit: options?.maxLimit ?? defaultMaxLimit,
	}

	if (limits.defaultLimit < 1 || limits.defaultLimit > limits.maxLimit) {
		throw new Error(
			`Pagination: defaultLimit (${limits.defaultLimit}) must be between 1 and maxLimit (${limits.maxLimit})`,
		)
	}

	return limits
}

/**
 * Longest accepted `page` or `limit` text: room for the 16 digits of
 * `Number.MAX_SAFE_INTEGER` twice over, leading zeros included.
 */
export const maxIntegerParameterLength = 32

/**
 * Longest accepted cursor, shared with the servers that issue them:
 * `@turystack/nestjs-database` imports it and never hands out a longer one.
 * Its Postgres `findPage` carries the boundary row's sort values while they
 * fit, and only the row's key past this length.
 */
export const maxCursorLength = 4096

/**
 * A positive integer parameter. Text is trimmed, blank is absent, over
 * `maxIntegerParameterLength` characters is `pagination_integer_too_long`, and what
 * remains is digits only: `0x10`, `1e1`, `2.5` or `-1` is
 * `pagination_integer_invalid` (unlike `z.coerce.number()`, which reads them).
 * Numbers pass through for clients that already parsed the URL, and one that
 * is not an integer is `pagination_integer_invalid` too.
 */
const IntegerParameterSchema = (max: number) =>
	z
		.union([
			z.number(),
			z.string(),
		])
		.optional()
		.transform((value, context) => {
			if (value === undefined) {
				return undefined
			}

			if (typeof value === 'number') {
				const isInteger = Number.isInteger(value)

				if (isInteger) {
					return value
				}

				pushIssue(context, value, {
					code: 'pagination_integer_invalid',
				})
				return z.NEVER
			}

			const text = trimQuery(value)
			if (text === undefined) {
				return undefined
			}
			const isTooLong = exceedsMaxLength(context, text, {
				code: 'pagination_integer_too_long',
				max: maxIntegerParameterLength,
			})

			if (isTooLong) {
				return z.NEVER
			}
			const isDigits = /^\d+$/.test(text)

			if (!isDigits) {
				pushIssue(context, text, {
					code: 'pagination_integer_invalid',
				})
				return z.NEVER
			}

			return Number(text)
		})
		.pipe(z.int().min(1).max(max).optional())

const LimitSchema = ({ defaultLimit, maxLimit }: Required<PaginationOptions>) =>
	IntegerParameterSchema(maxLimit)
		.transform((value) => value ?? defaultLimit)
		.meta({
			description: `Items per page (1–${maxLimit}, default ${defaultLimit})`,
			example: defaultLimit,
		})

/**
 * Blank cursors are absent: `?next_cursor=` (or only spaces) is not a request
 * for cursor mode. A cursor is opaque, so it is never trimmed; over
 * `maxCursorLength` characters it is `pagination_cursor_too_long`.
 */
const CursorParameterSchema = (description: string) =>
	z
		.string()
		.optional()
		.transform((value, context) => {
			if (value === undefined) {
				return undefined
			}

			const trimmedCursor = value.trim()

			if (!trimmedCursor) {
				return undefined
			}
			const isTooLong = exceedsMaxLength(context, value, {
				code: 'pagination_cursor_too_long',
				max: maxCursorLength,
			})

			if (isTooLong) {
				return z.NEVER
			}

			return value
		})
		.meta({
			description,
			example: 'eyJpZCI6IjEyMyJ9',
		})

/** Capped so the offset `(page - 1) * limit` stays a safe integer. */
const PageParameterSchema = ({ maxLimit }: Required<PaginationOptions>) =>
	IntegerParameterSchema(Math.floor(Number.MAX_SAFE_INTEGER / maxLimit))

export type PagePagination = {
	limit: number
	mode: 'page'
	page: number
}

export type CursorDirection = 'next' | 'previous'

/**
 * Cursor pagination. `cursor` is absent on the first page; `next` reads the
 * page after the cursor, `previous` the page before it.
 */
export type CursorPagination = {
	cursor?: {
		direction: CursorDirection
		value: string
	}
	limit: number
	mode: 'cursor'
}

export type Pagination = CursorPagination | PagePagination

const toCursorPagination = (value: {
	limit: number
	next_cursor?: string
	previous_cursor?: string
}): CursorPagination => {
	const result: CursorPagination = {
		limit: value.limit,
		mode: 'cursor',
	}

	if (value.next_cursor !== undefined) {
		result.cursor = {
			direction: 'next',
			value: value.next_cursor,
		}
	}
	if (value.previous_cursor !== undefined) {
		result.cursor = {
			direction: 'previous',
			value: value.previous_cursor,
		}
	}

	return result
}

const rejectBothCursors = (
	value: {
		next_cursor?: string
		previous_cursor?: string
	},
	context: Pick<z.core.ParsePayload, 'issues'>,
) => {
	if (value.next_cursor !== undefined && value.previous_cursor !== undefined) {
		pushIssue(
			context,
			value,
			{
				code: 'pagination_conflicting_cursors',
			},
			[
				'previous_cursor',
			],
		)
		return true
	}

	return false
}

const serializeLimit = (limit: number, limits: Required<PaginationOptions>) =>
	limit === limits.defaultLimit ? undefined : String(limit)

const serializeCursor = (pagination: CursorPagination) => ({
	next_cursor:
		pagination.cursor?.direction === 'next'
			? pagination.cursor.value
			: undefined,
	previous_cursor:
		pagination.cursor?.direction === 'previous'
			? pagination.cursor.value
			: undefined,
})

/**
 * Query schema for page-based pagination (`?page=2&limit=10`), with limits
 * set per endpoint.
 *
 * @example
 * PagePaginationSchema({ maxLimit: 50 }).parse({ page: '2' })
 * // { limit: 10, mode: 'page', page: 2 }
 */
export const PagePaginationSchema = (options?: PaginationOptions) => {
	const limits = resolveOptions(options)
	const parameterSchema = z.object({
		limit: LimitSchema(limits),
		page: PageParameterSchema(limits)
			.transform((value) => value ?? 1)
			.meta({
				description: 'Page number, from 1',
				example: 1,
			}),
	})

	return registerGroup(
		parameterSchema.transform(
			(value): PagePagination => ({
				limit: value.limit,
				mode: 'page',
				page: value.page,
			}),
		),
		parameterSchema,
		(pagination) => ({
			limit: serializeLimit(pagination.limit, limits),
			page: pagination.page === 1 ? undefined : String(pagination.page),
		}),
	)
}

/**
 * Query schema for cursor-based pagination
 * (`?limit=10&next_cursor=…` or `?previous_cursor=…`, never both).
 *
 * @example
 * CursorPaginationSchema().parse({ next_cursor: 'abc' })
 * // { cursor: { direction: 'next', value: 'abc' }, limit: 10, mode: 'cursor' }
 */
export const CursorPaginationSchema = (options?: PaginationOptions) => {
	const limits = resolveOptions(options)
	const parameterSchema = z.object({
		limit: LimitSchema(limits),
		next_cursor: CursorParameterSchema('Cursor of the next page'),
		previous_cursor: CursorParameterSchema('Cursor of the previous page'),
	})

	return registerGroup(
		parameterSchema.transform((value, context) => {
			const hasBothCursors = rejectBothCursors(value, context)

			if (hasBothCursors) {
				return z.NEVER
			}

			return toCursorPagination(value)
		}),
		parameterSchema,
		(pagination) => ({
			limit: serializeLimit(pagination.limit, limits),
			...serializeCursor(pagination),
		}),
	)
}

/**
 * Query schema accepting page OR cursor pagination — never both. The output
 * is discriminated on `mode`; nothing sent resolves to page 1, so cursor
 * mode always carries a cursor here. An endpoint whose first page is
 * already cursor-based (DynamoDB, worker scans) uses `CursorPaginationSchema`.
 *
 * @example
 * PaginationSchema().parse({ page: '2' })         // { limit: 10, mode: 'page', page: 2 }
 * PaginationSchema().parse({ next_cursor: 'abc' }) // { cursor: { direction: 'next', value: 'abc' }, limit: 10, mode: 'cursor' }
 * PaginationSchema().parse({ page: '2', next_cursor: 'abc' }) // throws pagination_mixed_modes
 */
export const PaginationSchema = (options?: PaginationOptions) => {
	const limits = resolveOptions(options)
	const parameterSchema = z.object({
		limit: LimitSchema(limits),
		next_cursor: CursorParameterSchema('Cursor of the next page (cursor mode)'),
		page: PageParameterSchema(limits).meta({
			description: 'Page number, from 1 (page mode)',
			example: 1,
		}),
		previous_cursor: CursorParameterSchema(
			'Cursor of the previous page (cursor mode)',
		),
	})

	return registerGroup(
		parameterSchema.transform(
			(value, context): PagePagination | Required<CursorPagination> => {
				const hasCursor =
					value.next_cursor !== undefined || value.previous_cursor !== undefined

				if (value.page !== undefined && hasCursor) {
					pushIssue(
						context,
						value,
						{
							code: 'pagination_mixed_modes',
						},
						[
							'page',
						],
					)
					return z.NEVER
				}

				const hasBothCursors = rejectBothCursors(value, context)

				if (hasBothCursors) {
					return z.NEVER
				}

				if (hasCursor) {
					return toCursorPagination(value) as Required<CursorPagination>
				}

				return {
					limit: value.limit,
					mode: 'page',
					page: value.page ?? 1,
				}
			},
		),
		parameterSchema,
		(pagination) =>
			pagination.mode === 'page'
				? {
						limit: serializeLimit(pagination.limit, limits),
						page: pagination.page === 1 ? undefined : String(pagination.page),
					}
				: {
						limit: serializeLimit(pagination.limit, limits),
						...serializeCursor(pagination),
					},
	)
}

/** Response meta for page-based pagination. */
export const PagePaginationMetaSchema = z.object({
	limit: z.number().meta({
		description: 'Items per page',
		example: 10,
	}),
	page: z.number().meta({
		description: 'Current page',
		example: 1,
	}),
	total_items: z.number().meta({
		description: 'Total items',
		example: 100,
	}),
	total_pages: z.number().meta({
		description: 'Total pages',
		example: 10,
	}),
})

export type PagePaginationMeta = z.infer<typeof PagePaginationMetaSchema>

/**
 * Response meta for cursor-based pagination. Both cursors travel back so
 * the client can move either way; each is absent at its end of the list.
 */
export const CursorPaginationMetaSchema = z.object({
	has_more: z.boolean().default(false).meta({
		description: 'Whether a next page exists',
		example: true,
	}),
	limit: z.number().meta({
		description: 'Items per page',
		example: 10,
	}),
	next_cursor: z.string().optional().meta({
		description: 'Cursor of the next page; send it as next_cursor',
		example: 'eyJpZCI6IjEyMyJ9',
	}),
	previous_cursor: z.string().optional().meta({
		description: 'Cursor of the previous page; send it as previous_cursor',
		example: 'eyJpZCI6IjEwMSJ9',
	}),
})

export type CursorPaginationMeta = z.infer<typeof CursorPaginationMetaSchema>

/**
 * Response meta discriminated on `mode` — matches whichever mode was requested.
 * Named `PaginationMeta`, so an OpenAPI document publishes it once, with the
 * `discriminator` an SDK reads, and every page envelope refers to it.
 */
export const PaginationMetaSchema = z
	.discriminatedUnion('mode', [
		PagePaginationMetaSchema.extend({
			mode: z.literal('page'),
		}),
		CursorPaginationMetaSchema.extend({
			mode: z.literal('cursor'),
		}),
	])
	.meta({
		id: 'PaginationMeta',
	})

export type PaginationMeta = z.infer<typeof PaginationMetaSchema>

const EnvelopeSchema = <T extends z.ZodTypeAny, M extends z.ZodTypeAny>(
	dataSchema: T,
	metaSchema: M,
) =>
	z
		.object({
			data: z.array(dataSchema),
		})
		.extend({
			meta: metaSchema,
		})

/**
 * Response envelope for mode-dynamic pagination: `{ data: T[], meta }` with
 * the meta discriminated on `mode` — the canonical shape for list endpoints
 * that accept page or cursor.
 *
 * @example
 * PaginatedResponseSchema(OrderSchema)
 */
export const PaginatedResponseSchema = <T extends z.ZodTypeAny>(
	dataSchema: T,
) => EnvelopeSchema(dataSchema, PaginationMetaSchema)

export type PaginatedResponse<T> = {
	data: T[]
	meta: PaginationMeta
}

/**
 * Response envelope for page-based pagination: `{ data: T[], meta }`.
 *
 * @example
 * PagePaginatedResponseSchema(OrderSchema)
 */
export const PagePaginatedResponseSchema = <T extends z.ZodTypeAny>(
	dataSchema: T,
) => EnvelopeSchema(dataSchema, PagePaginationMetaSchema)

export type PagePaginatedResponse<T> = {
	data: T[]
	meta: PagePaginationMeta
}

/**
 * Response envelope for cursor-based pagination: `{ data: T[], meta }`.
 *
 * @example
 * CursorPaginatedResponseSchema(OrderSchema)
 */
export const CursorPaginatedResponseSchema = <T extends z.ZodTypeAny>(
	dataSchema: T,
) => EnvelopeSchema(dataSchema, CursorPaginationMetaSchema)

export type CursorPaginatedResponse<T> = {
	data: T[]
	meta: CursorPaginationMeta
}
