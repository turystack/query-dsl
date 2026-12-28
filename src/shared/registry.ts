import type z from 'zod'

/** A schema read from, and written to, one query parameter named by its shape key. */
type ParameterCodec = {
	kind: 'parameter'
	serialize: (value: never) => string | undefined
}

/**
 * A schema spread over several parameters (`search` + `search_in`, `page` +
 * `limit`…). `parameters` is the flat object the group reads its input from.
 */
type GroupCodec = {
	kind: 'group'
	parameters: z.ZodObject
	serialize: (value: never) => Record<string, string | undefined>
}

export type QueryCodecEntry = GroupCodec | ParameterCodec

/**
 * Every schema built by the lib registers how its parsed value goes back to
 * the URL, so `toSearchParameters` never asks the caller for a serializer. Keyed
 * by instance: wrapping a schema (`.optional()`, `.meta()`) yields a new one
 * the codec no longer recognises.
 */
const registry = new WeakMap<z.ZodType, QueryCodecEntry>()

export const registerParameter = <S extends z.ZodType>(
	schema: S,
	serialize: (value: z.output<S>) => string | undefined,
): S => {
	registry.set(schema, {
		kind: 'parameter',
		serialize,
	})
	return schema
}

export const registerGroup = <S extends z.ZodType>(
	schema: S,
	parameters: z.ZodObject,
	serialize: (value: z.output<S>) => Record<string, string | undefined>,
): S => {
	registry.set(schema, {
		kind: 'group',
		parameters,
		serialize,
	})
	return schema
}

export const getQueryCodec = (schema: z.ZodType) => registry.get(schema)
