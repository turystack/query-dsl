/**
 * Reserved words that filter on whether a column holds a value at all:
 * `empty` (null, or an empty array for tag columns) and `present`.
 * Accepted by the range, money, date, list, ids and tags schemas.
 */
export const presenceWords = [
	'empty',
	'present',
] as const

export type Presence =
	| {
			operator: 'empty'
	  }
	| {
			operator: 'present'
	  }

export const toPresence = (value: string): Presence | undefined => {
	if (value === 'empty' || value === 'present') {
		return {
			operator: value,
		}
	}

	return undefined
}
