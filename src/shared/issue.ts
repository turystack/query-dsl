import type z from 'zod'

/**
 * Every code this package writes on `parameters.code`. Codes are snake_case
 * (`pagination_integer_invalid`): they travel to the client in
 * `errors[].code` and key its translations.
 */
export type QueryIssueCode =
	| 'boolean_too_long'
	| 'date_invalid'
	| 'date_range_conflicting_bounds'
	| 'date_range_duplicated_operator'
	| 'date_range_empty'
	| 'date_range_invalid_format'
	| 'date_range_too_long'
	| 'ids_invalid_value'
	| 'ids_too_long'
	| 'ids_too_many'
	| 'ids_wrong_prefix'
	| 'list_invalid_value'
	| 'list_too_long'
	| 'money_range_conflicting_bounds'
	| 'money_range_duplicated_operator'
	| 'money_range_empty'
	| 'money_range_invalid_format'
	| 'money_range_too_long'
	| 'pagination_conflicting_cursors'
	| 'pagination_cursor_too_long'
	| 'pagination_integer_invalid'
	| 'pagination_integer_too_long'
	| 'pagination_mixed_modes'
	| 'range_conflicting_bounds'
	| 'range_duplicated_operator'
	| 'range_empty'
	| 'range_invalid_format'
	| 'range_too_long'
	| 'search_empty_term'
	| 'search_invalid_field'
	| 'search_mode_not_allowed'
	| 'search_too_long'
	| 'sort_conflicting_direction'
	| 'sort_invalid_field'
	| 'sort_too_long'
	| 'sort_too_many_fields'
	| 'tags_invalid_value'
	| 'tags_too_long'
	| 'tags_too_many'
	| 'timezone_invalid'
	| 'timezone_too_long'

/** The prefix a range-like schema gives the codes `parseBounds` writes. */
export type BoundsCodePrefix = 'date_range' | 'money_range' | 'range'

export type IssueParameters = {
	code: QueryIssueCode
} & Record<string, unknown>

/**
 * Records a custom issue whose stable `parameters.code` is what clients and
 * locales translate. `message` stays empty on purpose: the code is the
 * contract, the text belongs to the i18n layer. Group schemas pass `path`
 * so the issue lands on the parameter that caused it.
 */
export const pushIssue = (
	context: Pick<z.core.ParsePayload, 'issues'>,
	input: unknown,
	params: IssueParameters,
	path?: PropertyKey[],
) => {
	context.issues.push({
		code: 'custom',
		input,
		message: '',
		params,
		...(path && {
			path,
		}),
	})
}
