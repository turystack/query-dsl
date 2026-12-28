import { type Presence, presenceWords, toPresence } from './presence.js'

export type ListQuery =
	| Presence
	| {
			items: string[]
			operator: 'items'
			prefix: string
	  }

/**
 * Splits the shared comma-list grammar (`a,b`, `!a,b`, `all:a,b`, `empty`,
 * `present`) into its prefix and trimmed, deduplicated items. Each schema
 * decides which prefixes it accepts and how items are validated.
 *
 * Returns `undefined` when nothing is left to filter on (`''`, `,,,`, `!`).
 */
export const parseListQuery = (
	value: string | null | undefined,
	prefixes: readonly string[],
	normalize: (item: string) => string = (item) => item,
): ListQuery | undefined => {
	const trimmed = value?.trim()

	if (!trimmed) {
		return undefined
	}

	const presence = toPresence(trimmed)
	if (presence) {
		return presence
	}

	const prefix = prefixes.find((candidate) => trimmed.startsWith(candidate))
	const body = prefix ? trimmed.slice(prefix.length) : trimmed

	const items = [
		...new Set(
			body
				.split(',')
				.map((item) => normalize(item.trim()))
				.filter((item) => item.length > 0),
		),
	]

	if (items.length === 0) {
		return undefined
	}

	return {
		items,
		operator: 'items',
		prefix: prefix ?? '',
	}
}

/**
 * An item that would read differently once written back on its own: a
 * presence word (`empty,` → `empty`) or one starting with a grammar prefix
 * (`,!vip` → `!vip`). Schemas reject these so a value always round-trips.
 */
export const isAmbiguousListItem = (
	item: string,
	prefixes: readonly string[],
) => {
	const isPresenceWord = (presenceWords as readonly string[]).includes(item)

	if (isPresenceWord) {
		return true
	}

	const startsWithPrefix = prefixes.some((prefix) => item.startsWith(prefix))

	return startsWithPrefix
}

/**
 * Refuses, at declaration, allowed values the list grammar cannot carry:
 * reserved words, values starting with a prefix, commas, blanks or
 * surrounding spaces.
 */
export const assertListValues = (
	schemaName: string,
	values: readonly string[] | undefined,
	prefixes: readonly string[],
) => {
	const invalid = values?.find((value) => {
		const trimmed = value.trim()

		if (trimmed !== value || value.length === 0) {
			return true
		}

		const holdsComma = value.includes(',')

		if (holdsComma) {
			return true
		}

		const isAmbiguous = isAmbiguousListItem(value, prefixes)

		return isAmbiguous
	})

	if (invalid !== undefined) {
		throw new Error(
			`${schemaName}: "${invalid}" cannot be an allowed value — it is reserved, starts with a prefix (${prefixes.join(' ')}), holds a comma, or is blank`,
		)
	}
}
