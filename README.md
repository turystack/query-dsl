<div align="center">
  <a href="https://tury.dev"><img src="https://tury.dev/logo.svg" alt="Turystack" width="88" height="88" /></a>
  <h1>@turystack/query-dsl</h1>
  <p>Zod schemas and serializers for the query string of a list endpoint.</p>
  <p>
    <a href="https://www.npmjs.com/package/@turystack/query-dsl"><img src="https://img.shields.io/npm/v/@turystack/query-dsl" alt="npm version" /></a>
    <a href="https://github.com/turystack/query-dsl/actions/workflows/typecheck.yml"><img src="https://github.com/turystack/query-dsl/actions/workflows/typecheck.yml/badge.svg?branch=main" alt="Typecheck and Lint" /></a>
    <a href="https://github.com/turystack/query-dsl/actions/workflows/tests.yml"><img src="https://github.com/turystack/query-dsl/actions/workflows/tests.yml/badge.svg?branch=main" alt="Tests" /></a>
    <a href="https://github.com/turystack/query-dsl/actions/workflows/build.yml"><img src="https://github.com/turystack/query-dsl/actions/workflows/build.yml/badge.svg?branch=main" alt="Build" /></a>
    <a href="https://github.com/turystack/query-dsl/actions/workflows/tests.yml"><img src="https://img.shields.io/badge/coverage-%E2%89%A585%25%20per%20file-brightgreen" alt="Coverage of at least 85% in every file" /></a>
    <a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&amp;logoColor=white" alt="TypeScript" /></a>
    <a href="https://github.com/turystack/query-dsl/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" /></a>
  </p>
  <p>
    <a href="https://tury.dev/libs/query-dsl">Documentation</a> ·
    <a href="https://www.npmjs.com/package/@turystack/query-dsl">npm</a> ·
    <a href="https://github.com/turystack/query-dsl/issues">Issues</a>
  </p>
</div>

## What it solves

Zod schemas and serializers for type-safe HTTP query parameters.

- **Every part of a list:** search, filters, ranges, dates, sort and pagination.
- **One shape, two sides:** the API parses the query string, and the client writes it.
- **Refusals instead of guesses:** a repeated parameter or an unknown value does not pass.
- **Page or cursor** pagination, with a ceiling on the limit.

## Installation

```bash
pnpm add @turystack/query-dsl
```

### Peer dependencies

The host application provides these:

```bash
pnpm add zod
```

## Example

```ts
import {
  DateRangeSchema,
  ListSchema,
  PaginationSchema,
  QuerySchema,
  SortSchema,
  toSearchParameters,
} from '@turystack/query-dsl'

const orderShape = {
  created_at: DateRangeSchema,
  pagination: PaginationSchema({ defaultLimit: 20, maxLimit: 50 }),
  sort: SortSchema(['created_at', 'amount'], {
    default: [{ direction: 'desc', field: 'created_at' }],
  }),
  status: ListSchema(['pending', 'paid', 'cancelled']),
}

// API: the flat parameters in, one typed object out
const query = QuerySchema(orderShape).parse({ page: '2', status: '!cancelled' })

// Client: the same object back to the URL
toSearchParameters(orderShape, query).toString()
```

## Documentation

Options, API reference and examples:

**https://tury.dev/libs/query-dsl**

## Development

```bash
pnpm install
pnpm typecheck
pnpm check
pnpm test
pnpm build
```

## License

[MIT](https://github.com/turystack/query-dsl/blob/main/LICENSE) © Turystack
