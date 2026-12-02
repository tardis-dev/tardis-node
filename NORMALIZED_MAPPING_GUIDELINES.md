# Normalized Mapping Guidelines

Use this when implementing or reviewing `src/mappers/{exchange}.ts`. [ADD_NEW_EXCHANGE.md](ADD_NEW_EXCHANGE.md) owns the workflow; this document owns normalized mapper semantics, and [EXCHANGE_NUMERIC_FIELDS.md](EXCHANGE_NUMERIC_FIELDS.md) explains how to parse numbers.

These rules apply to new and modified mappers. Older untouched mappers may predate them, so verify recorded data before changing an existing mapper.

## General Rules

- Map fields only when the exchange field has the same meaning as the normalized type. Leave ambiguous fields unmapped until docs or captured messages confirm the meaning.
- Preserve exchange identifiers without losing precision. Prefer strings when the exchange provides string ids.
- Use the exchange event timestamp for `timestamp`. Use `localTimestamp` only when the exchange does not provide a usable event time. Never replace `localTimestamp`.
- Never drop an L2 `book_change` because of its event time: when an exchange sends epoch 0 (`1970-01-01`), use `localTimestamp` and emit the snapshot or update unchanged so `OrderBook` never misses a reset or level change. For `book_ticker` feeds, skip verified inactive-symbol epoch-0 placeholders (for example Kraken `cancel_only` pairs).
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

- **Trades**: `side` is liquidity taker side. `buy` means the aggressor bought; `sell` means the aggressor sold. Invert maker-side flags when needed. If a trade channel sends a recent-trades snapshot followed by updates, map only updates unless the exchange has no incremental trade variant.
- **Book changes**: `book_change` is L2 market-by-price data (and the source for `quotes` and `book_snapshot_*` datasets via `OrderBook`). `isSnapshot=true` means consumers discard prior book state. `isSnapshot=false` means consumers apply absolute price-level amounts. `amount=0` removes the level. Never emit a negative amount.
- **Book tickers**: `book_ticker` comes from native top-of-book or BBO feeds (separate from L2-derived `quotes`). Do not expose `book_ticker` from a generic ticker just because it contains bid and ask fields unless API metadata and captured payloads show that this is the intended top-of-book product. Note that Bitfinex ticker sizes (`BID_SIZE`/`ASK_SIZE`) report the sum of up to 25 top levels rather than only top-of-book. Quote sides follow [Quote Sides](#quote-sides).
- **Derivative tickers**: keep `lastPrice`, `openInterest`, `indexPrice`, `markPrice`, funding fields, and predicted funding fields aligned with exchange meaning. `fundingRate` and `predictedFundingRate` are normalized to decimals (divide percentage feeds by `100`). `fundingTimestamp` is the next funding event timestamp. If funding, mark, index, or open interest arrive on different cadences, inspect live or recorded data for stale values and timestamp regressions before deciding which messages should emit.
- **Liquidations**: `side` is liquidation side. `buy` means a short position was liquidated; `sell` means a long position was liquidated. Do not copy an exchange order side unless it has that meaning.
- **Option summaries**: prefer explicit instrument metadata such as `indexAsset` or underlying asset fields over symbol parsing when the exchange provides it. IV fields (`markIV`, `bestBidIV`, `bestAskIV`) keep the exchange's native unit (for example Deribit reports percentages such as `55.2`, while Bybit, OKX, and Binance report decimals such as `0.55`). Quote sides follow [Quote Sides](#quote-sides).

## Quote Sides

Each quote has two sides, bid and ask. Each side is one price-and-amount pair (`bidPrice` + `bidAmount` or `askPrice` + `askAmount` in `book_ticker`; `bestBidPrice` + `bestBidAmount` or `bestAskPrice` + `bestAskAmount` in `option_summary`).

- Emit both fields of a side, or leave both `undefined`.
- A side is present only when its amount is greater than `0` and its price is valid for the instrument:
  - non-spread instruments (spot, futures, perpetuals, options): price greater than `0`;
  - spreads and combos: any finite price, because `0` and negative prices are real.
- A zero or negative amount means the exchange did not report a usable quote for that side, even when the price is not zero.
- Check bid and ask separately.
- Feeds with prices but no sizes (such as Polymarket `best_bid_ask`, where valid prices lie strictly inside `(0, 1)` and `0` / `1` mark an empty bid / ask): reject empty-side boundary prices and leave amounts `undefined`.
- Option summaries: when quotes and IV arrive in the same message (such as Deribit, Bybit, and Binance European Options), emit `bestBidIV` only when the bid side is present and `bestAskIV` only when the ask side is present (`markIV` does not depend on either side). Do not gate IV against quotes cached from a separate asynchronous channel (such as OKX `tickers` vs `opt-summary`).

## Book Snapshot Alignment

First identify where the initial book snapshot comes from:

- Native snapshot plus deltas: map the exchange snapshot as `isSnapshot=true`, then map later deltas as `isSnapshot=false`. An empty snapshot (`bids: [], asks: []`) is still a valid `isSnapshot=true` initialization or reset.
- Snapshot-only feed, such as a full L2 book pushed repeatedly: map each full book message as `isSnapshot=true`.
- Delta feed with a snapshot channel, such as Binance `depthSnapshot` plus `depth`: `getFilters()` must request both channels and buffer deltas until the snapshot arrives. Apply the buffered deltas newer than the snapshot to its levels, removing a level when a delta sets its amount to zero. Then emit one snapshot with the snapshot message's `localTimestamp`, followed by later deltas. Do not emit buffered deltas as separate messages after the snapshot; with their own earlier `localTimestamp` they would also break monotonic output order.
- Delta-only feed without a snapshot channel: do not mark a delta as a snapshot. Add a snapshot source first or leave the channel out of `normalizeBookChanges`.

For generated or REST-backed snapshots, verify the snapshot shape against recorder output and the exchange docs. Use the deepest documented snapshot level only after checking that the snapshot version still overlaps buffered deltas and does not introduce obvious rate-limit or retry issues. Historical replay should not repeat full sequence validation already performed by recorder; keep client-side logic to the minimal alignment needed to combine the snapshot with later deltas.
