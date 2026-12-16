# Normalized Mapping Guidelines

Use these rules to map exchange messages to [normalized types](../src/types.ts). For the integration workflow, see [Adding an exchange](ADD_NEW_EXCHANGE.md).

## General Rules

- Map a field only when exchange documentation or recordings confirm it has the same meaning as the normalized field. Preserve identifiers exactly.
- Use exchange event time for `timestamp`. Fall back to `localTimestamp` when needed and always preserve the original receipt time.
- Select the feed version by date. Keep incompatible formats in separate mappers. Add fallbacks or conversions only for verified feed variants.
- When combining channels, define which messages update state, which can emit rows and which supply the timestamp. Check for stale values and time regressions at startup and after reconnects.
- For existing integrations, verify units, missing values and instrument coverage in the mapper and in recordings. CSV availability can differ from Node output. Document exceptions in the mapper.

## Filters

- `getFilters` passes the requested symbols to every required channel, including side channels. An empty array means all symbols. For global channels without a symbol selector, always return `symbols: []`.
- Translate symbols only when a channel uses a different identifier. Preserve empty arrays and leave instrument selection to the mapper.
- Route by channel in `canHandle`. In `map`, emit only for the intended instruments, especially when a channel mixes instrument types.

## Type Semantics

- **Trades** report the taker’s side. Invert maker-side flags. Skip initial trade history when incremental updates are available.
- **Book changes** describe absolute amounts per price level. Zero removes a level. Verify what the sign means before converting signed amounts into nonnegative sizes. See [snapshot alignment](#book-snapshot-alignment).
- **Book tickers** come from a verified native best bid and ask feed. Derive `quotes` from L2.
- **Derivative tickers** track futures, perpetuals and combinations. Use the exchange’s price for the whole strategy. Keep quantities in exchange units. Express funding as a decimal per period. `fundingRate` applies at the next `fundingTimestamp`, and `predictedFundingRate` estimates the following period. See [cached state](EXCHANGE_NUMERIC_FIELDS.md#cached-state).
- **Liquidations** report the side that closes the position. A buy closes a short and a sell closes a long.
- **Option summaries** describe a single call or put with one strike and expiry. Prefer instrument metadata over symbol parsing. Preserve the exchange’s implied volatility units.

## Missing, Zero and Negative Values

Leave missing, null, blank or non-finite optional values `undefined`. Check the meaning of zero and negative values against recordings before choosing a [parser](EXCHANGE_NUMERIC_FIELDS.md#choosing-a-parser).

| Field                                                   | `0`      | `< 0`    |
| ------------------------------------------------------- | -------- | -------- |
| `fundingRate`, `predictedFundingRate`, greeks           | real     | real     |
| `derivative_ticker.openInterest`                        | real     | no value |
| option `openInterest` and `markPrice`                   | real     | no value |
| `lastPrice`, `indexPrice`, perpetual/future `markPrice` | no value | no value |
| spread and combo prices (`lastPrice`, `markPrice`)      | real     | real     |
| IV fields, `underlyingPrice`                            | no value | no value |

Keep a zero option mark unless the feed uses it to signal that the option is unpriced.

Validate fields independently. Exclude a field for an instrument type only when exchange documentation or recordings confirm the restriction. In a cached ticker, an invalid or missing value preserves the last valid observation, initially `undefined`.

Each bid or ask needs a positive amount and a positive price. Spreads and combinations can also have zero or negative prices. If either field is invalid, set both to `undefined`. On price-only feeds, validate just the price and leave the amount unset.

When a message includes both option quotes and implied volatility (IV), omit bid or ask IV if the corresponding quote is missing. If IV comes from a separate channel, validate it independently of cached quotes.

## Recent Trades on Resubscription

Bullish and Hyperliquid can repeat a short trade history after a single stream reconnects. A mapper that has emitted a live trade for that market can recover strictly later trades from an ordered history. Keep every distinct fill at the same new time. A live copy of a recovered fill must not be emitted twice. Hyperliquid identifies a fill by market, block time and trade ID.

Use the history message’s receive time as `localTimestamp`. Skip recognized history until a live trade arrives, including after a full disconnect. Trades that have rolled out of the history and unseen fills at the previous time can remain missing.

Hyperliquid sends recent trades just after its subscription reply. Filtered replay omits that reply. A recent history with only one block then looks like a live batch, so replay can still include it. Live batches can also contain exactly 30 trades.

## Book Snapshot Alignment

- Set `isSnapshot` on every full replacement, even when both sides are empty.
- For separate snapshot and delta channels, request both. Buffer deltas until the snapshot arrives. Apply newer deltas in order, then emit one snapshot with the snapshot message’s `localTimestamp`. Never replay buffered deltas separately.
- A delta-only feed needs a snapshot source before it can support `normalizeBookChanges`. Verify REST or generated snapshots against recordings. Use the deepest documented snapshot that overlaps the buffered deltas without causing rate limits or excessive retries.
- Keep every valid level change, even if its timestamp is missing or invalid. Use the receipt time or last valid timestamp. Skip only updates superseded by a snapshot or verified to be unrelated to the book. Explain skips in the mapper. Avoid repeating the recorder’s sequence checks during replay.
