# Normalized Mapping Guidelines

Use this when implementing or reviewing `src/mappers/{exchange}.ts`. [ADD_NEW_EXCHANGE.md](ADD_NEW_EXCHANGE.md) owns the workflow; this document owns normalized mapper semantics, and [EXCHANGE_NUMERIC_FIELDS.md](EXCHANGE_NUMERIC_FIELDS.md) owns numeric parsing helpers and pre-mapper integer precision.

## General Rules

- Map a field only when the exchange field matches the normalized meaning, unit/scale, and time horizon. Leave mismatched or ambiguous fields `undefined` (with a mapper comment citing exchange docs) instead of force-mapping or inventing values. Keep genuine exchange values as sent (such as very high IVs on an active quote, negative funding, zero open interest, or spread prices `<= 0`).
- Preserve exchange identifiers without losing precision. Prefer strings when the exchange provides string ids.
- Use the exchange event timestamp for `timestamp`. Use `localTimestamp` only when the exchange does not provide a usable event time. Never replace `localTimestamp`.
- Never drop a valid L2 `book_change` because its event time is missing or invalid; use `localTimestamp` (or the last valid timestamp) so `OrderBook` never misses a reset or level change. Skip an L2 message only when it is older than the snapshot, or when recorded data shows it is not a real book update; explain such a skip in a comment in the mapper.
- Do not add fallback fields, default values, sequence branches, or type coercion unless official docs, captured messages, or recorder output show that variant.
- If an exchange changes raw API format over time, keep mapper implementations date-based and separate even when Tardis channel names stay the same. Do not mix old and new payload fields in one parser branch unless the same upstream API version documents both variants.
- When normalized output combines multiple partial channels, use existing state helper patterns and pick one regular WebSocket channel to emit and own `timestamp` (add a second emitter only when independent updates would otherwise be lost or materially delayed; REST-polled `generated: true` and trade-only channels should update cached state only unless no regular WebSocket emitter exists). Every emitting channel must update `timestamp` with its own exchange event time when available, or `localTimestamp` when none exists.

## Filters

`getFilters(symbols)` receives an array; `[]` requests all symbols. Every returned filter carries a `symbols` array, and `[]` there also means all symbols.

- `getFilters` lists channels; it does not choose instruments. Pass the requested symbols to every channel the normalizer reads, including side channels such as mark price, index, funding or open interest. Do not filter requested symbols by instrument type: a spot symbol on a perpetual-only channel yields no data.
- Transform symbols only when a channel publishes the same instrument under a different identifier, such as an underlying index or a `MARK:` prefix. Use `symbols.map(...)` so `[]` stays `[]`.
- For a global channel that takes no symbols, such as Bitfinex liquidations, return `symbols: []`; the real-time feed subscribes globally.
- `canHandle` routes messages by channel, not by symbol pattern.
- `map` decides output. Let the chosen emitting channel(s) yield normalized messages (filtering out non-matching instrument classes in `map` when a channel mixes asset classes), and let auxiliary channels only update cached state.

Backpack derivative tickers are the reference implementation for channel routing and emitter ownership: `markPrice` emits; `ticker` and `openInterest` only update cached state.

## Type Semantics

- **Trades**: `side` is liquidity taker side. `buy` means the aggressor bought; `sell` means the aggressor sold. Invert maker-side flags when needed. If a trade channel sends a recent-trades snapshot followed by updates, map only updates unless the exchange has no incremental trade variant.
- **Book changes**: `book_change` is L2 market-by-price data (and the source for `quotes` and `book_snapshot_*` datasets via `OrderBook`). `isSnapshot=true` means consumers discard prior book state. `isSnapshot=false` means consumers apply absolute price-level amounts. `amount=0` removes the level. Never emit a negative amount; if the exchange sends signed amounts, check its docs for what the sign means and explain the mapping in a comment in the mapper.
- **Book tickers**: `book_ticker` comes from native top-of-book (BBO) feeds, separate from L2-derived `quotes`. Prefer a dedicated native BBO/L1 channel over a generic `ticker` when the exchange records one with matching live and historical cadence; use a generic `ticker` only when it is the sole native BBO source and its prices reflect top-of-book. Emit updates as received without global deduplication (including one-sided and empty-book updates). For snapshot-plus-delta L1 feeds, a snapshot replaces both sides and a delta preserves omitted sides.
- **Derivative tickers**: covers perpetuals, futures, and derivative spreads/combos — exclude spot pairs and single options. Emit updates only when a normalized field changes (using `PendingTickerInfoHelper` and its per-symbol `hasChanged()` check). Map `lastPrice` only from an actual trade price (not a book mid or derived price; leave `undefined` if unavailable). Normalize `fundingRate` and `predictedFundingRate` to decimals (divide percentage feeds by `100`). For periodic funding, `fundingRate` is the rate for the immediately upcoming settlement (`fundingTimestamp`) and `predictedFundingRate` estimates the following settlement — do not map running accruals or multi-settlement averages. For continuous funding without discrete settlements, map the instantaneous rate to `fundingRate` and leave `fundingTimestamp` and `predictedFundingRate` `undefined`.
- **Liquidations**: `side` is liquidation side. `buy` means a short position was liquidated; `sell` means a long position was liquidated. Do not copy an exchange order side unless it has that meaning.
- **Option summaries**: prefer explicit payload metadata (such as index identifiers or expiry timestamps) over symbol parsing; when a feed publishes no index identifier and has no documented index naming scheme, leave `underlyingIndex` as `''`. When deriving `expirationDate` from the symbol date, apply the exchange's documented per-underlying expiry time and timezone (including DST) instead of assuming `08:00 UTC`. Implied volatility (IV) fields (`markIV`, `bestBidIV`, `bestAskIV`) keep the exchange's native unit (percent or decimal, as sent).

## Missing, Zero and Negative Values

Optional numeric fields (`number | undefined` in `src/types.ts`) are `undefined` when the exchange sends nothing usable: missing, `null`, `""`, `NaN`, or infinity. Confirm what `0` and `< 0` mean in exchange docs and recorded data before choosing a parser:

| Field                                                   | `0`      | `< 0`    |
| ------------------------------------------------------- | -------- | -------- |
| `fundingRate`, `predictedFundingRate`, greeks           | real     | real     |
| `openInterest`, option `markPrice`                      | real     | no value |
| `lastPrice`, `indexPrice`, perpetual/future `markPrice` | no value | no value |
| spread and combo prices (`lastPrice`, `markPrice`)      | real     | real     |
| IV fields, `underlyingPrice`                            | no value | no value |

Bid and ask sides (`book_ticker` and `option_summary`):

- When a feed provides top-of-book amounts, price and amount of one side are a pair: emit both, or emit both as `undefined`.
- On feeds with top-of-book amounts, a side is present only when `amount > 0` and its price is valid (`price > 0`, or any finite price for spreads and combos).
- If a feed provides top-of-book prices without valid top-of-book amounts (such as multi-level depth sums), validate the price—using the size field only to reject an empty side when zero size marks absence—and leave amounts `undefined` with a mapper comment.
- In `option_summary`, when quote sides and side IV arrive in the same message, emit `bestBidIV`/`bestAskIV` only when that quote side is present and IV `> 0`; validate `markIV` independently. When side IV and BBO come from separate unsynchronized channels, validate side IV on its own value and explain the exception in a mapper comment.

Validate each remaining field on its own value using the table above. Apart from a same-message quote side (price, amount, and option side IV), do not hide a valid value just because another field in the message is missing or `0`.

If an exchange needs a different rule, explain why in a comment in its mapper, not here. For TypeScript parsing helpers, see [EXCHANGE_NUMERIC_FIELDS.md](EXCHANGE_NUMERIC_FIELDS.md).

## Book Snapshot Alignment

First identify where the initial book snapshot comes from:

- Native snapshot plus deltas: map the exchange snapshot as `isSnapshot=true`, then map later deltas as `isSnapshot=false`. An empty snapshot (`bids: [], asks: []`) is still a valid `isSnapshot=true` initialization or reset.
- Snapshot-only feed, such as a full L2 book pushed repeatedly: map each full book message as `isSnapshot=true`.
- Delta feed with a snapshot channel, such as Binance `depthSnapshot` plus `depth`: `getFilters()` must request both channels and buffer deltas until the snapshot arrives. Apply the buffered deltas newer than the snapshot to its levels, removing a level when a delta sets its amount to zero. Then emit one snapshot with the snapshot message's `localTimestamp`, followed by later deltas. Do not emit buffered deltas as separate messages after the snapshot; with their own earlier `localTimestamp` they would also break monotonic output order.
- Delta-only feed without a snapshot channel: do not mark a delta as a snapshot. Add a snapshot source first or leave the channel out of `normalizeBookChanges`.

For generated or REST-backed snapshots, verify the snapshot shape against recorder output and the exchange docs. Use the deepest documented snapshot level only after checking that the snapshot version still overlaps buffered deltas and does not introduce obvious rate-limit or retry issues. Historical replay should not repeat full sequence validation already performed by recorder; keep client-side logic to the minimal alignment needed to combine the snapshot with later deltas.
