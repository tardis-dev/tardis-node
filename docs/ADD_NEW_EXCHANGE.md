# Adding a New Exchange

## Workflow

### 1. Add exchange constants

In `src/consts.ts`:

- Add exchange ID to the exchanges array
- Add every channel exposed by the Exchanges API. For hosted exchanges, use `https://api.tardis.dev/v1/exchanges/{exchange}`. If the exchange is not hosted yet, check the exchange definition in `../tardis-api/src/routes/exchanges/{exchange}.ts`.

### 2. Create mappers

Create `src/mappers/{exchange}.ts`. Implement `Mapper` from the target exchange contract. Use existing mappers for library conventions. Share only mapping or state behavior whose exchange or protocol semantics change together; keep variant-specific behavior with the variant.

Mappers to implement depend on what the exchange provides: trades, book changes, tickers, derivative tickers, liquidations, book tickers, options summaries, etc. Do not stop at the channel list; inspect the fields each channel carries and map every supported normalized type. Use [NORMALIZED_MAPPING_GUIDELINES.md](NORMALIZED_MAPPING_GUIDELINES.md) for normalized field semantics.

Put a coverage table in the pull request: every channel and message variant, its role (snapshot, delta, event, acknowledgement, status), the normalizer, the mapper action, and the evidence for it, such as a docs section, a captured payload, a replay range or a test case.

Mapper decisions to make explicit:

- **Symbols** — `availableSymbols[].id` from the Exchanges API is the case-sensitive public symbol used in native replay filters and real-time subscriptions. Normalized output uses the uppercase canonical instrument ID, so call `toUpperCase()` when the exchange can list mixed-case names. `disconnect` messages follow the same rule through `toNormalizedSymbols`, whose only exception is Kraken. Phemex derivative tickers break the rule (`cETHUSD`); do not copy them. Keep any subscription conversion explicit.
- **Filters** — implement `getFilters()` for each mapper to request the channels needed by that normalizer in `replayNormalized()` and `streamNormalized()`. Return only channels defined for that exchange in `src/consts.ts`. Follow the [filter rules](NORMALIZED_MAPPING_GUIDELINES.md#filters) for `getFilters()`, `canHandle()` and which channel emits output.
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

### 5. Validate live and replay output

Follow [Exchange Data Validation](EXCHANGE_DATA_VALIDATION.md) for live and replay checks against raw and normalized output.
