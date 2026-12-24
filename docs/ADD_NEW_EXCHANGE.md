# Adding a New Exchange

## Overview

Adding an exchange to tardis-node requires three things: mappers (transform raw exchange messages into normalized types), a real-time feed (WebSocket connection), and constant definitions.

## Workflow

### 1. Add exchange constants

In `src/consts.ts`:

- Add exchange ID to the exchanges array
- Add every channel exposed by the Exchanges API. For hosted exchanges, use `https://api.tardis.dev/v1/exchanges/{exchange}`. If the exchange is not hosted yet, check the exchange definition in `../tardis-api/src/routes/exchanges/{exchange}.ts`.

### 2. Create mappers

Create `src/mappers/{exchange}.ts`. Implement `Mapper` from the target exchange contract. Use existing mappers for library conventions. Share only mapping or state behavior whose exchange or protocol semantics change together; keep variant-specific behavior with the variant.

Before coding, inspect the contract in this order:

1. Hosted Exchanges API: `https://api.tardis.dev/v1/exchanges/{exchange}` owns the current channels, symbol ids, and instrument classification for hosted exchanges.
2. If the exchange is not hosted yet, use `../tardis-api/src/routes/exchanges/{exchange}.ts`.
3. `src/types.ts` owns normalized TypeScript shapes.
4. `src/mappers/{exchange}.ts` owns mapper registration, normalizer coverage, and date-based API version selection for that exchange. `src/mappers/index.ts` only aggregates exchange mapper registries.
5. Official exchange docs and captured raw messages own upstream payload meaning.

Make a coverage table from the channels exposed by the Exchanges API, exchange docs, captured WebSocket messages, and recorded raw replay when available. `sourceFor` is supporting context: use it to understand why a channel sources a normalized type, not as a replacement for inspecting the channel payload.

For each channel and message variant, record the message role, exact mapper action, and concrete evidence for the decision. Evidence should point to a docs section, captured payload, replay range, or test case. Do not infer the role from the channel name alone; exchanges use different conventions for snapshots, deltas, events, subscription acknowledgements, cached payloads, and status messages.

Use this shape in the PR description or implementation notes:

| Channel | Message variants | Role | Normalizer | Mapper action | Evidence / test payload |
| ------- | ---------------- | ---- | ---------- | ------------- | ----------------------- |
|         |                  |      |            |               |                         |

Mappers to implement depend on what the exchange provides: trades, book changes, tickers, derivative tickers, liquidations, book tickers, options summaries, etc. Do not stop at the channel list; inspect the fields each channel carries and map every supported normalized field. List each field left `undefined` in the table, with the recorded messages searched for it. Use [NORMALIZED_MAPPING_GUIDELINES.md](NORMALIZED_MAPPING_GUIDELINES.md) for normalized field semantics.

Mapper decisions to make explicit:

- **Symbols** — `availableSymbols[].id` from the Exchanges API is the case-sensitive public symbol used in native replay filters and real-time subscriptions. Normalized output uses the uppercase canonical instrument ID, so call `toUpperCase()` when the exchange can list mixed-case names. `disconnect` messages follow the same rule through `toNormalizedSymbols`, whose only exception is Kraken. Phemex derivative tickers break the rule (`cETHUSD`); do not copy them. Keep any subscription conversion explicit.
- **Filters** — implement `getFilters()` for each mapper to request the channels needed by that normalizer in `replayNormalized()` and `streamNormalized()`. Return only channels defined for that exchange in `src/consts.ts`. Follow the [filter rules](NORMALIZED_MAPPING_GUIDELINES.md#filters) for `getFilters()`, `canHandle()` and which channel emits output.
- **Message roles** — map snapshots, deltas, trades, ticker updates, status messages, and acknowledgements according to the exchange contract, not the channel name alone.
- **Generated snapshots** — when `normalizeBookChanges()` needs a generated or REST-backed snapshot, prove the snapshot can synchronize with buffered deltas in both real-time and replay paths.
- **Stream restarts** — if a mapper keeps state, [check whether it needs `reset(symbols)`](NORMALIZED_MAPPING_GUIDELINES.md#general-rules). Verify that restarting one symbol leaves other symbols unaffected.
- **Partial feeds** — when a normalized output is built from multiple partial messages, document which message owns the output timestamp, which messages only update cached state, and any partial message intentionally chosen as an output source.

Export an `{exchange}Mappers` registry from `src/mappers/{exchange}.ts` with `exchangeMappers()`.

- Use existing exchange IDs and mapper-kind keys; registry keys are validated.
- Use plain factories for stable mappings, for example `trades: () => new ExchangeTradesMapper()`.
- If a mapper constructor needs configuration beyond the exchange ID, pass a named options object, for example `new ExchangeBookChangeMapper('exchange', { depth: 50 })`.
- Use `mapper([{ until, use }, { use }])` only when the exchange changed mapper behavior over time.
- Register the registry in `src/mappers/index.ts`.

### 3. Create real-time feed

Create `src/realtimefeeds/{exchange}.ts`. Extend `RealTimeFeedBase` with:

- WebSocket URL
- Subscription message format
- Any exchange-specific hooks (decompression, heartbeat handling, error filtering)
- `getSequence` when the exchange documents a continuity rule for incremental messages. Use the documented previous/current fields and an unparsed channel or symbol key. Independent full-book snapshots do not need continuity checks.

When a channel subscription or REST poller needs symbols, throw `requires explicitly specified symbols` for both missing and empty `filter.symbols` instead of sending an empty list or `undefined`. Exchanges may accept an empty list and then send no data. Global channels that take no symbols subscribe without them. If the exchange rejects a subscription that lists other instrument types, such as spot symbols on a perpetual-only channel, drop those symbols in the real-time feed, not in `getFilters()`.

Register in `src/realtimefeeds/index.ts`.

### Adding a channel to an existing exchange

When adding a channel to an existing exchange, extend its constants. If `stream()` should expose it, extend the current real-time feed. For REST-backed channels, implement the endpoint's cadence and rate-limit contract explicitly. Change mappers only when the channel contributes to normalized output.

### Upgrading an existing exchange API

When stored raw payloads change, keep old and new parsing in separate mapper classes selected by the UTC minute at which the recordings change format. If the exchange made the switch, find the last old and the first new message instead of assuming midnight. Base both versions on real messages and release support for the new stored format before recorder starts writing it. Before a future cutover, test the new mapper directly on captured payloads or temporarily place the test cutover before the recorded slice, then restore the final UTC date; local E2E with a pre-cutover slice selects the old mapper. Update the real-time feed when the live subscription contract changes, coordinating that release with upstream availability.

### 4. Test

Add mapper tests in `test/mappers.test.ts` using real exchange payloads copied from docs or captured WebSocket messages. Keep them in the shared mapper snapshot test unless the exchange needs unusual replay behavior.

Mapper tests should cover:

- every mapper registered for the exchange
- each normalized data type the exchange supports
- representative message variants for each mapped channel
- order book snapshot and delta behavior, when the exchange provides both
- message variants that should intentionally emit nothing
- numeric edge cases from [EXCHANGE_NUMERIC_FIELDS.md](EXCHANGE_NUMERIC_FIELDS.md)
- separate price/index/underlying messages that update mapper state without directly emitting normalized output
- no `NaN`, `Infinity`, invalid `Date`, or schema-required `undefined` values in emitted normalized messages

Run tests and validation — see AGENTS.md for the full checklist.

### 5. Validate live and replay output

Follow [Exchange Data Validation](EXCHANGE_DATA_VALIDATION.md) for live and replay checks against raw and normalized output.

## Decision Points

- **Date-based mapper versioning** — If the exchange changed its raw API format at some point, define the switch in the exchange mapper registry with `mapper([{ until, use }, { use }])`. Use separate mapper classes for each raw format even when public Tardis channel names stayed the same. Look at existing `*Mappers` exports in `src/mappers/{exchange}.ts` files for the pattern.
- **Multi-connection feeds** — Some exchanges need multiple WebSocket connections, for example separate endpoints or REST pollers. The base class supports this via `MultiConnectionRealTimeFeedBase`. Do not split symbols across connections; see [ARCHITECTURE.md](../ARCHITECTURE.md#real-time-streaming).
- **Decompression** — Some exchanges compress WebSocket messages. Override the decompress hook if needed.
- **Filter optimization** — The base class has `optimizeFilters()` for normalizing subscription filters. Override if the exchange needs special handling.
