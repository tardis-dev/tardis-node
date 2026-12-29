# tardis-node

Public npm package (`tardis-dev`). Provides async iterator API for historical replay and real-time streaming of cryptocurrency market data, with exchange-specific mappers for normalization.

## Build & Test

Use the Node.js version from `.nvmrc` and its bundled npm.

```bash
npm run build        # tsc
npm test             # build + node:test
npm run check-format # prettier check
```

The suite is a small core, not coverage. A test belongs in it only if a silent break would lose, reorder or corrupt market data, leak an API key, or break a documented promise to customers.

- `test/mappers.test.ts` maps real messages of every exchange and compares the output with a snapshot. When a mapper starts to handle a new exchange, message format or channel, add real messages that reach the new code, run the full `npm run test:update-snapshots` and check the snapshot diff against the raw messages.
- `test/exchange-feeds.test.ts` covers the real-time feeds in one place: a snapshot of the address and subscription messages of every exchange, and a table with a missing update for every feed that checks sequence numbers. When a feed changes, check the snapshot diff; when a feed gets a sequence check, add a row to the table.
- `test/mapper-switches.test.ts` checks which channel is requested on each side of a switch date.
- Do not add other tests by default, not even for a new feature or bug fix. Prove the change on real or recorded data as described in [Validation](#validation) and put the evidence in the PR.
- Add another test only when it meets the rule above and no existing test covers the case. Extend an existing test when one fits, go through the public API, and see the test fail with the code broken on purpose before keeping it. Do not add a test file for one exchange's real-time feed.
- One test replays a short fixed range from the public Tardis API, so the suite needs network access.

## Editing Rules

- Keep backward compatibility for public API signatures — this is a published npm package
- Maintain cache key stability (filters are normalized/sorted intentionally)
- Preserve memory-safe streaming behavior (avoid large in-memory buffering)
- Exchange additions must update realtime feed + mapper registries consistently
- Code must read every recording correctly, old and new. A delisted symbol, a closed exchange or a retired message format is no reason to remove its handling from mappers, filters or replay. Before removing a rule there, compare the replay output before and after on recordings from the time the rule was needed.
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
