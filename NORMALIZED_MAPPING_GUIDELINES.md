# Normalized Mapping Guidelines

Use this when implementing or reviewing `src/mappers/{exchange}.ts`. [ADD_NEW_EXCHANGE.md](ADD_NEW_EXCHANGE.md) owns the workflow; this document owns normalized mapper semantics, and [EXCHANGE_NUMERIC_FIELDS.md](EXCHANGE_NUMERIC_FIELDS.md) owns TypeScript parsing helpers, cache notes, and pre-mapper JSON precision.

Normalized fields feed `OrderBook`, CSV datasets, and customer models directly, so a fabricated or silently dropped value corrupts downstream output. Exchanges encode "no value" inconsistently (`0`, `-1`, `""`, `null`, a zero-size quote side, or an invalid timestamp), while for other fields `0` or a negative number is a real market state (open interest, funding rates, greeks, spread prices). For every field, verify the exchange contract against docs and recorded data so the mapper emits real values unchanged, emits `undefined` when the exchange reported nothing, and never drops valid book updates.

These rules apply to new and modified mappers. Older untouched mappers may predate them (for example parsing quote sides field by field); change existing mapper behavior only with recorded-data evidence. Mechanical helper renames alone do not require rewriting legacy mappers.

## General Rules

- Map fields only when the exchange field has the same meaning as the normalized type. Leave ambiguous fields unmapped until docs or captured messages confirm the meaning.
- Preserve exchange identifiers without losing precision. Prefer strings when the exchange provides string ids.
- Use the exchange event timestamp for `timestamp`. Use `localTimestamp` only when the exchange does not provide a usable event time. Never replace `localTimestamp`.
- Never drop a valid L2 `book_change` solely because its event time is missing or invalid (such as `1970-01-01`, `0001-01-01`, or a malformed timestamp): fall back to `localTimestamp` (or a prior valid timestamp) so `OrderBook` never misses a reset or level change. Skip an L2 frame only during snapshot-delta alignment for updates older than the snapshot, or when recorded data proves the frame is an invalid placeholder rather than a real book update (for example Gate.io `id: 0, t: 0` or OKX Spreads `seqId: -1, ts: "0"` emitted between full snapshots). For stateless `book_ticker` feeds, skip verified inactive-symbol placeholder frames (such as Kraken `cancel_only` pairs).
- Do not add fallback fields, default values, sequence branches, or type coercion unless official docs, captured messages, or recorder output show that variant.
- If an exchange changes raw API format over time, keep mapper implementations date-based and separate even when Tardis channel names stay the same. Do not mix old and new payload fields in one parser branch unless the same upstream API version documents both variants.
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
- **Book tickers**: `book_ticker` comes from native top-of-book or BBO feeds (separate from L2-derived `quotes`). Do not expose `book_ticker` from a generic ticker just because it contains bid and ask fields unless API metadata and captured payloads show that this is the intended top-of-book product. Note that Bitfinex ticker sizes (`BID_SIZE`/`ASK_SIZE`) report the sum of up to 25 top levels rather than only top-of-book.
- **Derivative tickers**: keep `lastPrice`, `openInterest`, `indexPrice`, `markPrice`, funding fields, and predicted funding fields aligned with exchange meaning. `fundingRate` and `predictedFundingRate` are normalized to decimals (divide percentage feeds by `100`). `fundingTimestamp` is the next funding event timestamp. If funding, mark, index, or open interest arrive on different cadences, inspect live or recorded data for stale values and timestamp regressions before deciding which messages should emit.
- **Liquidations**: `side` is liquidation side. `buy` means a short position was liquidated; `sell` means a long position was liquidated. Do not copy an exchange order side unless it has that meaning.
- **Option summaries**: prefer explicit instrument metadata such as `indexAsset` or underlying asset fields over symbol parsing when the exchange provides it. IV fields (`markIV`, `bestBidIV`, `bestAskIV`) keep the exchange's native unit (for example Deribit reports percentages such as `55.2`, while Bybit, OKX, and Binance report decimals such as `0.55`).

## Missing, Zero and Negative Values

Missing, `null`, `""`, or non-finite optional values always normalize to `undefined`. Whether `0` or a negative number is real depends on the field and the verified exchange contract:

| Normalized field                                      | Semantics of `0` and `< 0`                                                                                | Real exchange case                                                                           |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `fundingRate`, `predictedFundingRate`                 | Both `0` and `< 0` are real market values.                                                                | HTX `estimated_rate: null` → `undefined` (not `0`); negative rates preserved.                |
| `openInterest`                                        | `0` is real (no open contracts). Reject `< 0` only if recorded data shows bad negatives.                  | Bybit/OKX options send `"0"` while using `""` for missing fields.                            |
| Option `markPrice` and greeks                         | `0` is real (deep OTM/ITM or expiring); signed greeks allow `< 0`. Gate if exchange uses `0` as unpriced. | Binance/Bybit deep ITM `delta: 1, gamma: 0`; Huobi options `mark_price: 0` = unpriced model. |
| `lastPrice`, `indexPrice`, perp/future `markPrice`    | Strictly `> 0` on non-spread instruments; `0` means no trade or uninitialized market → `undefined`.       | CryptoFacilities `last: 0` before first trade → `undefined`.                                 |
| `bestBidIV`, `bestAskIV`, `markIV`, `underlyingPrice` | Strictly `> 0` by default; drops `0` and negative sentinels unless the feed documents valid zero IV.      | Binance Options `b: "-1.0"` or `"-0.00000001"` when IV is unavailable → `undefined`.         |
| Quote sides (`book_ticker`, `option_summary`)         | Each side is one price-and-amount unit (see rules below).                                                 | Binance `REU` `"0.00000000"`, Gate.io `""`, Kraken `qty: 0`, Deribit spread price `0`.       |
| L2 `book_change` amount                               | `0` removes the price level; never emit `< 0`.                                                            | BingX Spot `-2.6e-8` cleared-level dust clamped to `0`.                                      |

**Quote sides** (`bidPrice`/`bidAmount`, `askPrice`/`askAmount` in `book_ticker`; `bestBid*`/`bestAsk*` in `option_summary`):

- Check bid and ask separately, and emit both fields of a side or leave both `undefined`.
- A side is present only when `amount > 0` and its price is valid: `price > 0` for non-spread instruments, or any finite price for spreads and combos (where `0` and negative prices are real). A zero or negative amount means no usable quote even when price is non-zero.
- Feeds that publish prices without sizes (such as Polymarket `best_bid_ask`, where valid prices lie strictly inside `(0, 1)` and `0` / `1` mark an empty bid / ask, or Huobi options) reject empty-side boundary prices and leave amounts `undefined`.
- Option summaries: when quotes and IV arrive in the same message (Deribit, Bybit, Binance European Options), emit `bestBidIV` / `bestAskIV` only when the matching side is present (`markIV` is independent). Do not gate IV against quotes cached from a separate asynchronous channel (such as OKX `tickers` vs `opt-summary`).

For the TypeScript helpers, real payload examples, stateful cache behavior, and pre-mapper JSON precision rules, see [EXCHANGE_NUMERIC_FIELDS.md](EXCHANGE_NUMERIC_FIELDS.md).

## Book Snapshot Alignment

First identify where the initial book snapshot comes from:

- Native snapshot plus deltas: map the exchange snapshot as `isSnapshot=true`, then map later deltas as `isSnapshot=false`. An empty snapshot (`bids: [], asks: []`) is still a valid `isSnapshot=true` initialization or reset.
- Snapshot-only feed, such as a full L2 book pushed repeatedly: map each full book message as `isSnapshot=true`.
- Delta feed with a snapshot channel, such as Binance `depthSnapshot` plus `depth`: `getFilters()` must request both channels and buffer deltas until the snapshot arrives. Apply the buffered deltas newer than the snapshot to its levels, removing a level when a delta sets its amount to zero. Then emit one snapshot with the snapshot message's `localTimestamp`, followed by later deltas. Do not emit buffered deltas as separate messages after the snapshot; with their own earlier `localTimestamp` they would also break monotonic output order.
- Delta-only feed without a snapshot channel: do not mark a delta as a snapshot. Add a snapshot source first or leave the channel out of `normalizeBookChanges`.

For generated or REST-backed snapshots, verify the snapshot shape against recorder output and the exchange docs. Use the deepest documented snapshot level only after checking that the snapshot version still overlaps buffered deltas and does not introduce obvious rate-limit or retry issues. Historical replay should not repeat full sequence validation already performed by recorder; keep client-side logic to the minimal alignment needed to combine the snapshot with later deltas.
