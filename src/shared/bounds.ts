import z from 'zod'

import { type BoundsCodePrefix, pushIssue } from './issue.js'
import { type Presence, toPresence } from './presence.js'

export type Bounds<T> = {
	greaterThan?: T
	greaterThanOrEqual?: T
	lessThan?: T
	lessThanOrEqual?: T
}

/**
 * Output of every range-like schema. `equal` never coexists with a bound, so it
 * is its own variant; `range` carries at most one lower (`greaterThan` | `greaterThanOrEqual`) and
 * one upper (`lessThan` | `lessThanOrEqual`) bound.
 */
export type BoundsFilter<T> =
	| ({
			operator: 'range'
	  } & Bounds<T>)
	| {
			operator: 'equal'
			value: T
	  }
	| Presence

export type Bound<T> = {
	inclusive: boolean
	value: T
}

const operatorKeys = {
	'<': 'lessThan',
	'<=': 'lessThanOrEqual',
	'=': 'equal',
	'>': 'greaterThan',
	'>=': 'greaterThanOrEqual',
} as const

type Operator = keyof typeof operatorKeys

const operatorPattern = '(?:>=|<=|>|<|=)'

/** Builds the `>=a;<=b` format regex around one value pattern. */
export const boundsRegex = (valuePattern: string) =>
	new RegExp(
		`^${operatorPattern}${valuePattern}(?:;${operatorPattern}${valuePattern})*$`,
	)

type ParseBoundsOptions<T> = {
	/** Error-code prefix: `range` → `range_empty`, `range_invalid_format`… */
	codePrefix: BoundsCodePrefix
	/**
	 * Says whether `lower..upper` holds no value. `undefined` means the two
	 * bounds cannot be compared before resolution (e.g. relative dates).
	 */
	isEmpty: (lower: Bound<T>, upper: Bound<T>) => boolean | undefined
	/** Parses one value; pushes its own issue and returns `undefined` on failure. */
	parseValue: (
		raw: string,
		context: Pick<z.core.ParsePayload, 'issues'>,
	) => T | undefined
	regex: RegExp
}

/**
 * Parses the shared range grammar (`>=a;<b`, `=a`, `empty`, `present`) and
 * enforces its laws: one use per operator, `greaterThan`/`greaterThanOrEqual` and `lessThan`/`lessThanOrEqual` never
 * together, `=` alone, and a non-empty interval.
 */
export const parseBounds = <T>(
	value: string,
	context: Pick<z.core.ParsePayload, 'issues'>,
	options: ParseBoundsOptions<T>,
): BoundsFilter<T> | typeof z.NEVER => {
	const { codePrefix } = options

	const presence = toPresence(value)
	if (presence) {
		return presence
	}

	const isWellFormed = options.regex.test(value)

	if (!isWellFormed) {
		pushIssue(context, value, {
			code: `${codePrefix}_invalid_format`,
		})
		return z.NEVER
	}

	const parsed = new Map<Operator, T>()

	for (const part of value.split(';')) {
		const [, operatorSymbol, raw] = part.match(/^(>=|<=|>|<|=)(.*)$/) as [
			string,
			Operator,
			string,
		]

		const isDuplicated = parsed.has(operatorSymbol)

		if (isDuplicated) {
			pushIssue(context, operatorSymbol, {
				code: `${codePrefix}_duplicated_operator`,
			})
			return z.NEVER
		}

		const parsedValue = options.parseValue(raw, context)
		if (parsedValue === undefined) {
			return z.NEVER
		}

		parsed.set(operatorSymbol, parsedValue)
	}

	const hasEqual = parsed.has('=')
	const hasGreaterThan = parsed.has('>')
	const hasGreaterThanOrEqual = parsed.has('>=')
	const hasLessThan = parsed.has('<')
	const hasLessThanOrEqual = parsed.has('<=')
	const conflicting =
		(hasEqual && parsed.size > 1) ||
		(hasGreaterThan && hasGreaterThanOrEqual) ||
		(hasLessThan && hasLessThanOrEqual)

	if (conflicting) {
		pushIssue(context, value, {
			code: `${codePrefix}_conflicting_bounds`,
		})
		return z.NEVER
	}

	const equalValue = parsed.get('=')
	if (equalValue !== undefined) {
		return {
			operator: 'equal',
			value: equalValue,
		}
	}

	const lower = toBound(parsed, '>', '>=')
	const upper = toBound(parsed, '<', '<=')

	let isEmptyRange = false

	if (lower && upper) {
		const emptiness = options.isEmpty(lower, upper)

		isEmptyRange = emptiness === true
	}

	if (isEmptyRange) {
		pushIssue(context, value, {
			code: `${codePrefix}_empty`,
		})
		return z.NEVER
	}

	const result: BoundsFilter<T> = {
		operator: 'range',
	}

	for (const [operatorSymbol, parsedValue] of parsed) {
		result[operatorKeys[operatorSymbol] as keyof Bounds<T>] = parsedValue
	}

	return result
}

const toBound = <T>(
	parsed: Map<Operator, T>,
	exclusive: Operator,
	inclusive: Operator,
): Bound<T> | undefined => {
	const hasExclusive = parsed.has(exclusive)

	if (hasExclusive) {
		return {
			inclusive: false,
			value: parsed.get(exclusive) as T,
		}
	}
	const hasInclusive = parsed.has(inclusive)

	if (hasInclusive) {
		return {
			inclusive: true,
			value: parsed.get(inclusive) as T,
		}
	}

	return undefined
}

/** Emptiness for totally ordered values (numbers, instants). */
export const isEmptyOrdered = <T>(
	lower: Bound<T>,
	upper: Bound<T>,
	toNumber: (value: T) => number,
) => {
	const low = toNumber(lower.value)
	const high = toNumber(upper.value)

	return lower.inclusive && upper.inclusive ? low > high : low >= high
}

/**
 * Serializes a range-like filter back into the query grammar, lower bound
 * first. Returns `undefined` for an absent filter.
 */
export const boundsToQuery = <T>(
	filter: BoundsFilter<T> | undefined,
	format: (value: T) => string | undefined,
): string | undefined => {
	if (!filter) {
		return undefined
	}

	if (filter.operator === 'empty' || filter.operator === 'present') {
		return filter.operator
	}

	if (filter.operator === 'equal') {
		const formatted = format(filter.value)
		return formatted === undefined ? undefined : `=${formatted}`
	}

	const parts: string[] = []
	const ordered = [
		[
			'>=',
			filter.greaterThanOrEqual,
		],
		[
			'>',
			filter.greaterThan,
		],
		[
			'<=',
			filter.lessThanOrEqual,
		],
		[
			'<',
			filter.lessThan,
		],
	] as const

	for (const [operatorSymbol, bound] of ordered) {
		if (bound === undefined) {
			continue
		}

		const formatted = format(bound)
		if (formatted !== undefined) {
			parts.push(`${operatorSymbol}${formatted}`)
		}
	}

	return parts.length > 0 ? parts.join(';') : undefined
}
