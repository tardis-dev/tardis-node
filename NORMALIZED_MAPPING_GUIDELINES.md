# Normalized Mapping Guidelines

Use this when implementing or reviewing `src/mappers/{exchange}.ts`. [ADD_NEW_EXCHANGE.md](ADD_NEW_EXCHANGE.md) owns the workflow; this document owns normalized mapper semantics, and [EXCHANGE_NUMERIC_FIELDS.md](EXCHANGE_NUMERIC_FIELDS.md) owns numeric parsing helpers and pre-mapper integer precision.

## General Rules

- Map fields only when the exchange field has the same meaning as the normalized type. Leave ambiguous fields unmapped until docs or captured messages confirm the meaning.
- Preserve exchange identifiers without losing precision. Prefer strings when the exchange provides string ids.
- Use the exchange event timestamp for `timestamp`. Use `localTimestamp` only when the exchange does not provide a usable event time. Never replace `localTimestamp`.
- Never drop a valid L2 `book_change` because its event time is missing or invalid; use `localTimestamp` (or the last valid timestamp) so `OrderBook` never misses a reset or level change. Skip an L2 message only when it is older than the snapshot, or when recorded data shows it is not a real book update; explain such a skip in a comment in the mapper.
- Do not add fallback fields, default values, sequence branches, or type coercion unless official docs, captured messages, or recorder output show that variant.
- If an exchange changes raw API format over time, keep mapper implementations date-based and separate even when Tardis channel names stay the same. Do not mix old and new payload fields in one parser branch unless the same upstream API version documents both variants.
- When normalized output is built from multiple partial messages, use existing state helper patterns and pick one payload type to provide the output timestamp. Other channels should update cached state only unless they are intentionally chosen as output sources and their timestamp and field semantics are validated.

## Filters

`getFilters(symbols)` receives an array; `[]` requests all symbols. Every returned filter carries a `symbols` array, and `[]` there also means all symbols.

- `getFilters` lists channels; it does not choose instruments. Pass the requested symbols to every channel the normalizer reads, including side channels such as mark price, index, funding or open interest. Do not filter requested symbols by instrument type: a spot symbol on a perpetual-only channel yields no data.
- Transform symbols only when a channel publishes the same instrument under a different identifier, such as an underlying index or a `MARK:` prefix. Use `symbols.map(...)` so `[]` stays `[]`.
- For a global channel that takes no symbols, such as Bitfinex liquidations, return `symbols: []`; the real-time feed subscribes globally.
- `canHandle` routes messages by channel, not by symbol pattern.
- `map` decides output. Let one channel that exists only for the relevant instruments emit the normalized message, and let other channels only update cached state.

Backpack derivative tickers are the reference implementation: `markPrice` emits; `ticker` and `openInterest` only update cached state.

## Type Semantics

- **Trades**: `side` is liquidity taker side. `buy` means the aggressor bought; `sell` means the aggressor sold. Invert maker-side flags when needed. If a trade channel sends a recent-trades snapshot followed by updates, map only updates unless the exchange has no incremental trade variant.
- **Book changes**: `book_change` is L2 market-by-price data (and the source for `quotes` and `book_snapshot_*` datasets via `OrderBook`). `isSnapshot=true` means consumers discard prior book state. `isSnapshot=false` means consumers apply absolute price-level amounts. `amount=0` removes the level. Never emit a negative amount; if the exchange sends signed amounts, check its docs for what the sign means and explain the mapping in a comment in the mapper.
- **Book tickers**: `book_ticker` comes from native top-of-book (best bid and offer, BBO) feeds, separate from L2-derived `quotes`. Do not expose `book_ticker` from a generic ticker just because it contains bid and ask fields unless API metadata and captured payloads show that this is the intended top-of-book product.
- **Derivative tickers**: keep `lastPrice`, `openInterest`, `indexPrice`, `markPrice`, funding fields, and predicted funding fields aligned with exchange meaning. `fundingRate` and `predictedFundingRate` are normalized to decimals (divide percentage feeds by `100`). `fundingTimestamp` is the next funding event timestamp. Emit `derivative_ticker` for perpetuals and futures, not for spot or single options. If funding accrues continuously instead of at fixed times, map the current rate to `fundingRate`, leave `fundingTimestamp` and `predictedFundingRate` `undefined`, and do not map rolling averages such as Deribit `funding_8h`. When fields come from several channels, check live or recorded data for stale cached values before choosing which channel emits. Do not drop a message because its exchange timestamp is older than the previous one; `PendingTickerInfoHelper` already keeps the output timestamp from going backwards.
- **Liquidations**: `side` is liquidation side. `buy` means a short position was liquidated; `sell` means a long position was liquidated. Do not copy an exchange order side unless it has that meaning. If one trade liquidates positions on both sides, emit one liquidation per liquidated side.
- **Option summaries**: prefer explicit instrument metadata such as `indexAsset` or underlying asset fields over symbol parsing when the exchange provides it. Implied volatility (IV) fields (`markIV`, `bestBidIV`, `bestAskIV`) keep the exchange's native unit (percent or decimal, as sent).

## Missing, Zero and Negative Values

Optional numeric fields (`number | undefined` in `src/types.ts`) are `undefined` when the exchange sends nothing usable: missing, `null`, `""`, `NaN`, or infinity. Confirm what `0` and `< 0` mean in exchange docs and recorded data before choosing a parser:

| Field                                                   | `0`               | `< 0`           |
| ------------------------------------------------------- | ----------------- | --------------- |
| `fundingRate`, `predictedFundingRate`                   | real              | real            |
| `openInterest`                                          | real              | not expected    |
| option `markPrice`, greeks                              | real              | real for greeks |
| `lastPrice`, `indexPrice`, perpetual/future `markPrice` | no value          | no value        |
| spread and combo prices (`lastPrice`, `markPrice`)      | real              | real            |
| IV fields, `underlyingPrice`                            | no value          | no value        |
| L2 `amount`                                             | removes the level | never emit      |

Bid and ask sides (`book_ticker` and `option_summary`):

- Price and amount of one side are a pair: emit both, or emit both as `undefined`.
- A side is present only when `amount > 0` and its price is valid (`price > 0`, or any finite price for spreads and combos).
- If a feed sends prices without amounts, validate the price alone and leave amounts `undefined`.
- If one message contains both a side and its IV, emit `bestBidIV` / `bestAskIV` only when that side is present. If IV arrives on a separate channel, emit it as sent; do not check it against quotes cached from another channel.

If an exchange needs a different rule, explain why in a comment in its mapper, not here. For TypeScript parsing helpers, see [EXCHANGE_NUMERIC_FIELDS.md](EXCHANGE_NUMERIC_FIELDS.md).

## Book Snapshot Alignment

First identify where the initial book snapshot comes from:

- Native snapshot plus deltas: map the exchange snapshot as `isSnapshot=true`, then map later deltas as `isSnapshot=false`. An empty snapshot (`bids: [], asks: []`) is still a valid `isSnapshot=true` initialization or reset.
- Snapshot-only feed, such as a full L2 book pushed repeatedly: map each full book message as `isSnapshot=true`.
- Delta feed with a snapshot channel, such as Binance `depthSnapshot` plus `depth`: `getFilters()` must request both channels and buffer deltas until the snapshot arrives. Apply the buffered deltas newer than the snapshot to its levels, removing a level when a delta sets its amount to zero. Then emit one snapshot with the snapshot message's `localTimestamp`, followed by later deltas. Do not emit buffered deltas as separate messages after the snapshot; with their own earlier `localTimestamp` they would also break monotonic output order.
- Delta-only feed without a snapshot channel: do not mark a delta as a snapshot. Add a snapshot source first or leave the channel out of `normalizeBookChanges`.

For generated or REST-backed snapshots, verify the snapshot shape against recorder output and the exchange docs. Use the deepest documented snapshot level only after checking that the snapshot version still overlaps buffered deltas and does not introduce obvious rate-limit or retry issues. Historical replay should not repeat full sequence validation already performed by recorder; keep client-side logic to the minimal alignment needed to combine the snapshot with later deltas.
