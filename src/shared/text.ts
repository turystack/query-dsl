import type z from 'zod'

import { pushIssue, type QueryIssueCode } from './issue.js'

/**
 * Trims a raw query value. Blank or whitespace-only input is absent
 * (`undefined`) — the rule every filter follows, so `?price=%20` filters
 * nothing instead of failing.
 */
export const trimQuery = (value: string | null | undefined) => {
	const trimmed = value?.trim()

	return trimmed || undefined
}

/**
 * The length cap every filter carries, checked on the trimmed text before
 * any parsing. Pushes `code` with `max` and returns `true` when `text` is
 * longer than `max`.
 */
export const exceedsMaxLength = (
	context: Pick<z.core.ParsePayload, 'issues'>,
	text: string,
	options: {
		code: QueryIssueCode
		max: number
	},
) => {
	if (text.length <= options.max) {
		return false
	}

	pushIssue(context, text.length, {
		code: options.code,
		max: options.max,
	})
	return true
}
