# Exchange Numeric Field Mapping

Use the exchange contract for each field before choosing a parser. The key question is whether `0` is a real market value or an exchange placeholder for no value.

## Preserve Precision Before Mapping

Integers above `Number.MAX_SAFE_INTEGER` can lose digits during `JSON.parse`, before a mapper runs. The shared [message parser](src/parsemessage.ts) preserves affected IDs and timestamps as strings in both replay and real-time feeds. It is selected once per feed; exchanges without precision fixes use `JSON.parse` directly.

Bitvavo Market Data Pro uses different units for the same field name:

| Message                                                                                | Field                | Unit         | Decoded value |
| -------------------------------------------------------------------------------------- | -------------------- | ------------ | ------------- |
| [Trade](https://docs.bitvavo.com/docs/ws-market-data-pro-api/trades-subscription/)     | `timestamp`          | milliseconds | number        |
| Trade                                                                                  | `timestampNs`        | nanoseconds  | string        |
| [Book update](https://docs.bitvavo.com/docs/ws-market-data-pro-api/book-subscription/) | `timestamp`          | nanoseconds  | string        |
| [Get order book](https://docs.bitvavo.com/docs/ws-market-data-pro-api/get-order-book/) | `response.timestamp` | nanoseconds  | string        |

The Bitvavo parser quotes only 19-digit values in these timestamp fields. The mapper removes the last three digits, then converts the remaining microseconds to a number. Millisecond trade timestamps remain numeric. `replay({ skipDecoding: true })` preserves the original message bytes.

## Parser Choices

| Case                                | Parser                              | Use when                                                                                                                        |
| ----------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Required numeric field              | `Number(value)`                     | The exchange contract and recorded payloads guarantee a non-null numeric value (never `null`, `""`, or missing).                |
| Optional numeric field, `0` valid   | `asNumberOrUndefined(value)`        | Missing/null/empty/non-finite values map to `undefined`, and `0` is a real market value that must be emitted or cached.         |
| Optional numeric field, `0` invalid | `asNonZeroNumberOrUndefined(value)` | Missing/null/empty/non-finite values and `0` map to `undefined` (for example outright prices where `0` signals no trade/quote). |

Never pass a nullable or optional field through bare `Number(value)` — in JavaScript `Number(null)` and `Number('')` silently evaluate to `0`.

## Field Domains

Choose the parser by normalized field domain, not by ad-hoc exchange guesses:

| Normalized field group                                                            | Meaning of `0` / negative                        | Rule / parser                                                                                   |
| --------------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `openInterest`, `fundingRate`, `predictedFundingRate`, option `markPrice`, greeks | `0` is a real state; rates and greeks are signed | `asNumberOrUndefined` (never zero-filter)                                                       |
| Spread and combo prices (bid, ask, last, mark, trade, L2)                         | `0` and negative prices are real                 | `asNumberOrUndefined` (size `> 0` decides top-of-book side presence)                            |
| Outright `lastPrice`, `indexPrice`, `markPrice`, `underlyingPrice`                | `0` is an absence placeholder                    | `asNonZeroNumberOrUndefined`                                                                    |
| Top-of-book quote sides (`book_ticker`, `option_summary` bid/ask)                 | size `<= 0` means the side is absent             | Parse size and price with `asNumberOrUndefined`; emit side only when size `> 0` and price valid |
| Option implied volatilities (`bestBidIV`, `bestAskIV`, `markIV`)                  | `<= 0` (including `-1`) means unavailable        | Parse with `asNumberOrUndefined`, require `> 0`; gate `bestBidIV`/`bestAskIV` on side presence  |
| Timestamps (`timestamp`, `fundingTimestamp`, `expirationDate`)                    | epoch `0` (`1970-01-01`) is invalid              | Fall back to `localTimestamp` for `timestamp`, `undefined` for `fundingTimestamp`, drop expiry  |

### Top-of-Book Side Pattern

On feeds that carry sizes, use an allocation-free side check so both fields are emitted together or both are `undefined`, without blacklisting venue placeholder prices (such as `0`, `1`, or `999999999`) and without dropping `0` or negative spread quotes:

```ts
const rawBidAmount = asNumberOrUndefined(raw.bidSize)
const bidPrice = rawBidAmount !== undefined && rawBidAmount > 0 ? asNumberOrUndefined(raw.bidPrice) : undefined
const bidAmount = bidPrice !== undefined ? rawBidAmount : undefined
```

On feeds without a size field (for example Polymarket `best_bid_ask`, where valid prices lie strictly inside `(0, 1)`), validate the price against the venue's bounds/sentinels and leave the amount `undefined`.

## Stateful Mapper Note

`PendingTickerInfoHelper` update methods ignore `undefined`. When a cached field can legitimately change to zero, use `asNumberOrUndefined` so the zero overwrites the previous non-zero value:

```ts
pendingTickerInfo.updateFundingRate(asNumberOrUndefined(message.data.fundingRate))
pendingTickerInfo.updateOpenInterest(asNumberOrUndefined(message.data.openInterest))
```

Do not pass bare `Number(nullableField)` into cached setters (`Number(null)` fabricates `0`). When an authoritative message explicitly withdraws a previously cached field (for example `null` on a previously populated forecast), clear the cached field rather than leaving the old value behind.
