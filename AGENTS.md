# tardis-node

Public npm package (`tardis-dev`). Provides async iterator API for historical replay and real-time streaming of cryptocurrency market data, with exchange-specific mappers for normalization.

## Build & Test

Use the Node.js version from `.nvmrc` and its bundled npm.

```bash
npm run build        # tsc
npm test             # build + node:test
npm run check-format # prettier check
```

The default suite includes one short, fixed replay through the public Tardis API. Use `RUN_LIVE_TESTS=1 npm test` only when the change or investigation depends on broader external exchange or Tardis API behavior.

- Prefer assertions against public output and stable protocol contracts over private helpers or call shapes.
- Use small fixed fixtures or local HTTP servers when a failure state must be controlled deterministically.
- Snapshot stable raw-to-normalized mappings and short fixed historical replays, not unbounded live output.
- When independently verified output changes require snapshot updates, use the full `npm run test:update-snapshots` command and inspect the resulting diff; a filtered native snapshot update prunes unmatched snapshots from the same file.
- Add regression tests for behavior that could lose, reorder, delay, or mis-normalize market data; do not add a test solely because a helper or branch exists.

## Editing Rules

- Keep backward compatibility for public API signatures — this is a published npm package
- Maintain cache key stability (filters are normalized/sorted intentionally)
- Preserve memory-safe streaming behavior (avoid large in-memory buffering)
- Exchange additions must update realtime feed + mapper registries consistently
- Run the repo formatter/check-format before handoff and before staging, committing, or opening a PR.

## Validation

- For new exchange support and behavior-changing mapper, real-time feed, filter, or upstream API version changes, follow the evidence checklist in [ADD_NEW_EXCHANGE.md](docs/ADD_NEW_EXCHANGE.md) and check raw and normalized output using [Exchange Data Validation](docs/EXCHANGE_DATA_VALIDATION.md); mapper snapshots alone are not enough.
- For source, test, dependency, or build configuration changes, run `npm test`.
- For files covered by Prettier, run `npm run check-format`.
- Manual `replay()` / `replayNormalized()` checks must run from a real `.mjs`/`.js` file, not from `node --input-type=module` or STDIN. Replay uses worker threads, and workers inherit `execArgv`; `--input-type` makes Node reject the worker file with `ERR_INPUT_TYPE_NOT_ALLOWED`.

## Operational Docs

- [ARCHITECTURE.md](ARCHITECTURE.md) — async iterators, replay pipeline, mapper system, order book
- [docs/ADD_NEW_EXCHANGE.md](docs/ADD_NEW_EXCHANGE.md) — add mappers and realtime feed for a new exchange
- [docs/NORMALIZED_MAPPING_GUIDELINES.md](docs/NORMALIZED_MAPPING_GUIDELINES.md) — normalized mapper semantics and snapshot alignment rules
- [docs/EXCHANGE_NUMERIC_FIELDS.md](docs/EXCHANGE_NUMERIC_FIELDS.md) — numeric parsing helpers and pre-mapper integer precision
- [docs/EXCHANGE_DATA_VALIDATION.md](docs/EXCHANGE_DATA_VALIDATION.md) — live, replay, and numeric-field checks against raw and normalized output

## Publishing

Published via GitHub Actions (`publish.yaml`). Do not publish manually unless explicitly requested.
