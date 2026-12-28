# Normalized Mapping Guidelines

Use these rules to map exchange messages to [normalized types](../src/types.ts). For the integration workflow, see [Adding an exchange](ADD_NEW_EXCHANGE.md).

## General Rules

- Map a field only when exchange documentation or recordings confirm it has the same meaning, unit and time horizon as the normalized field after conversion. Preserve identifiers exactly. A trade `id` must identify one fill. Use an order or event ID only if the feed has no fill ID.
- Use the exchange time of the reported change for `timestamp`, not the time of the last trade. If the feed has no such time, use `localTimestamp`. Always preserve the original receipt time.
- Use `reset(symbols)` and `resetSymbolState` when a restarted stream needs a fresh book or quote. Clear only the named symbols, or all symbols when `symbols` is `undefined`. For derivative tickers and option summaries, keep values from unaffected channels because they may never be resent. Extend `DerivativeTickerMapper` in every derivative ticker mapper: after a partial disconnect, replay uses it to return the next ticker even when nothing changed.
- Select the feed version by date. Keep incompatible formats in separate mappers. Add fallbacks or conversions only for verified feed variants.
- When combining channels, define which messages update state, which can emit rows and which supply the timestamp. Check for stale values and time regressions at startup and after reconnects.
- For existing integrations, verify units, missing values and instrument coverage in the mapper and in recordings. CSV availability can differ from Node output. Document exceptions in the mapper.

## Filters

- `getFilters` passes the requested symbols to every required channel, including side channels. An empty array means all symbols. For global channels without a symbol selector, always return `symbols: []`.
- Translate symbols only when a channel uses a different identifier. Preserve empty arrays and leave instrument selection to the mapper.
- Route by channel in `canHandle`. In `map`, emit only for the intended instruments, especially when a channel mixes instrument types.

## Type Semantics

- **Trades** report the taker’s side. Confirm what a side or maker flag means [against the order book](EXCHANGE_DATA_VALIDATION.md#validate-live-and-replay-output) before copying or inverting it. Emit only live trades. Skip the batch of past trades that some exchanges send after you subscribe. Return the trades of one message oldest first, also when the exchange lists them newest first.
- **Book changes** describe absolute amounts per price level. Zero removes a level. Verify what the sign means before converting signed amounts into nonnegative sizes. See [snapshot alignment](#book-snapshot-alignment).
- **Book tickers** come from a verified native best bid and ask feed. Use a generic ticker only if it is the only source. Emit repeated, one-sided and empty quotes as received. Derive `quotes` from L2.
- **Derivative tickers** track futures, perpetuals and combinations. Single options belong in option summaries; keep them here only if the exchange has no option summary mapper. Use the exchange’s price for the whole strategy. Keep quantities in exchange units. Exclude spot pairs. `lastPrice` is the last trade price, never a mid or mark price. Express funding as a decimal per period. `fundingRate` applies at the next `fundingTimestamp`, and `predictedFundingRate` estimates the following period. See [cached state](EXCHANGE_NUMERIC_FIELDS.md#cached-state).
- **Liquidations** report the side that closes the position. A buy closes a short and a sell closes a long. If a message has the average fill price and the total filled amount of the order, use them, not the limit price or the last fill. Otherwise use the price and amount the exchange publishes.
- **Option summaries** describe a single call or put with one strike and expiry. Prefer instrument metadata over symbol parsing. Set `underlyingIndex` to `''` if the feed provides neither an identifier nor a documented naming rule. Preserve the exchange’s implied volatility units.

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

A bid or ask needs a positive price and a positive amount. If the feed has no amount field, keep a positive price and leave the amount `undefined`. If the amount is present but null, blank, zero or negative, the side is empty: set both to `undefined`. Spreads, combinations and some options can quote at zero or below. Keep such a price only with a positive amount.

When a message includes both option quotes and implied volatility (IV), omit bid or ask IV if the corresponding quote is missing. If IV comes from a separate channel, validate it independently of cached quotes.

## Book Snapshot Alignment

- Set `isSnapshot` on every full replacement, even when both sides are empty.
- For separate snapshot and delta channels, request both. Buffer deltas until the snapshot arrives. Apply newer deltas in order, then emit one snapshot with the snapshot message’s `localTimestamp`. Never replay buffered deltas separately.
- A delta-only feed needs a snapshot source before it can support `normalizeBookChanges`. Verify REST or generated snapshots against recordings. Use the deepest documented snapshot that overlaps the buffered deltas without causing rate limits or excessive retries.
- Keep every valid level change, even if its timestamp is missing or invalid. Use the receipt time or last valid timestamp. Skip only updates superseded by a snapshot or verified to be unrelated to the book. Explain skips in the mapper. Avoid repeating the recorder’s sequence checks during replay.
