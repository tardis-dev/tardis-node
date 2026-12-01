# Normalized Mapping Guidelines

Use this when implementing or reviewing `src/mappers/{exchange}.ts`. [ADD_NEW_EXCHANGE.md](ADD_NEW_EXCHANGE.md) owns the workflow; this document owns normalized mapper semantics.

## General Rules

- Map fields only when the exchange field has the same meaning as the normalized type. Leave ambiguous fields unmapped until docs or captured messages confirm the meaning.
- Preserve exchange identifiers without losing precision. Prefer strings when the exchange provides string ids.
- Use the exchange event timestamp for `timestamp`. Use `localTimestamp` only when the exchange does not provide a usable event time (including epoch `0` / `1970-01-01` placeholders). Never replace `localTimestamp`.
- Do not add fallback fields, default values, sequence branches, or type coercion unless official docs, captured messages, or recorder output show that variant.
- If an exchange changes raw API format over time, keep mapper implementations date-based and separate even when Tardis channel names stay the same. Do not mix old and new payload fields in one parser branch unless the same upstream API version documents both variants.
- For numeric parsing, follow [EXCHANGE_NUMERIC_FIELDS.md](EXCHANGE_NUMERIC_FIELDS.md). Missing, empty, null, or non-finite optional values should normalize to `undefined`.
- When normalized output is built from multiple partial messages, use existing state helper patterns and pick one payload type to own the output timestamp. Side-channel updates should update cached state only unless they are intentionally chosen as normalized output sources and their timestamp and field semantics are validated.

## Filters

`getFilters(symbols)` receives an array; `[]` requests all symbols. Every returned filter carries a `symbols` array, and `[]` there also means all symbols.

- `getFilters` lists channels; it does not choose instruments. Pass the requested symbols to every channel the normalizer reads, including side channels such as mark price, index, funding or open interest. Do not filter requested symbols by instrument type: a spot symbol on a perpetual-only channel yields no data.
- Transform symbols only when a channel publishes the same instrument under a different identifier, such as an underlying index or a `MARK:` prefix. Use `symbols.map(...)` so `[]` stays `[]`.
- For a global channel that takes no symbols, such as Bitfinex liquidations, return `symbols: []`; the real-time feed subscribes globally.
- `canHandle` routes messages by channel, not by symbol pattern.
- `map` decides output. Let one channel that exists only for the relevant instruments own the emitted message, and let other channels only update cached state.

Backpack derivative tickers are the reference implementation: `markPrice` emits; `ticker` and `openInterest` only update cached state.

## Type Semantics

- **Trades**: `side` is liquidity taker side. `buy` means the aggressor bought; `sell` means the aggressor sold. Invert maker-side flags when needed. If a trade channel sends a recent-trades snapshot followed by updates, map only updates unless the exchange has no incremental trade variant. Drop non-execution records and prints with `amount <= 0` (for example index/referential prints).
- **Book changes**: `book_change` is L2 market-by-price data. `isSnapshot=true` means consumers discard prior book state. `isSnapshot=false` means consumers apply absolute price-level amounts. `amount=0` removes the level. Pass exchange-reported levels through as sent (including zero or negative spread prices and snapshot zero-amount levels), and classify an empty full book snapshot as `isSnapshot=true` with empty arrays rather than an empty delta.
- **Book tickers**: `book_ticker` comes from native top-of-book or BBO feeds. Do not expose `book_ticker` from a generic ticker just because it contains bid and ask fields unless API metadata and captured payloads show that this is the intended top-of-book product. Treat each side (`bidPrice` + `bidAmount`, `askPrice` + `askAmount`) as one unit: on feeds that carry sizes, a side exists only when its displayed size is finite and `> 0` and its price is finite (allowing `0` and negative prices on spread/combo feeds); otherwise emit both fields as `undefined` (even if the exchange retains a zero-size level in its book). On feeds without a size field (for example Polymarket `best_bid_ask`), determine side absence from the exchange's price bounds or sentinels and leave amounts `undefined`. On partial-update feeds (for example Bitvavo), apply side coupling to the merged quote state, not to an individual patch.
- **Derivative tickers**: keep `lastPrice`, `openInterest`, `indexPrice`, `markPrice`, funding fields, and predicted funding fields aligned with exchange meaning. `fundingTimestamp` is the next funding event timestamp; omit it when missing or epoch `0`. Preserve real `0` for `openInterest`, `fundingRate`, and `predictedFundingRate` (and `0` or negative prices on spreads/combos); omit placeholder `0` for outright `lastPrice`, `indexPrice`, and `markPrice`. Never coerce `null` or empty optional fields to `0`. If funding, mark, index, or open interest arrive on different cadences, inspect live or recorded data for stale values and timestamp regressions before deciding which messages should emit.
- **Liquidations**: `side` is liquidation side. `buy` means a short position was liquidated; `sell` means a long position was liquidated. Do not copy an exchange order side unless it has that meaning. Drop records with `amount <= 0`.
- **Option summaries**: prefer explicit instrument metadata such as `indexAsset` or underlying asset fields over symbol parsing when the exchange provides it. Apply the same top-of-book side rule to `bestBidPrice`/`bestBidAmount` and `bestAskPrice`/`bestAskAmount`. Preserve real `0` for `openInterest`, `markPrice`, and greeks (`delta`, `gamma`, `vega`, `theta`, `rho`). Treat `<= 0` implied volatility (`bestBidIV`, `bestAskIV`, `markIV`) as `undefined`: emit `bestBidIV`/`bestAskIV` only when the corresponding quote side is present, while keeping a live quote intact when IV is unavailable; keep `markIV` independent of quotes.

## Book Snapshot Alignment

First identify where the initial book snapshot comes from:

- Native snapshot plus deltas: map the exchange snapshot as `isSnapshot=true`, then map later deltas as `isSnapshot=false`.
- Snapshot-only feed, such as a full L2 book pushed repeatedly: map each full book message as `isSnapshot=true`.
- Delta feed with a snapshot channel, such as Binance `depthSnapshot` plus `depth`: `getFilters()` must request both channels and buffer deltas until the snapshot arrives. Apply the buffered deltas newer than the snapshot to its levels, removing a level when a delta sets its amount to zero. Then emit one snapshot with the snapshot message's `localTimestamp`, followed by later deltas. Do not emit buffered deltas as separate messages after the snapshot; with their own earlier `localTimestamp` they would also break monotonic output order.
- Delta-only feed without a snapshot channel: do not mark a delta as a snapshot. Add a snapshot source first or leave the channel out of `normalizeBookChanges`.

For generated or REST-backed snapshots, verify the snapshot shape against recorder output and the exchange docs. Use the deepest documented snapshot level only after checking that the snapshot version still overlaps buffered deltas and does not introduce obvious rate-limit or retry issues. Historical replay should not repeat full sequence validation already performed by recorder; keep client-side logic to the minimal alignment needed to combine the snapshot with later deltas.
