# Exchange Numeric Field Mapping

How to parse exchange numbers in TypeScript mappers. [NORMALIZED_MAPPING_GUIDELINES.md](NORMALIZED_MAPPING_GUIDELINES.md) describes what each normalized field means.

These defaults apply to new and modified mappers. Before choosing a parser, confirm the exchange contract for the field against official docs and recorded data: is `0` or a negative value a real market value, or does the exchange use it to mean "no value"?

## Preserve Precision Before Mapping

Integers above `Number.MAX_SAFE_INTEGER` can lose digits during `JSON.parse`, before a mapper runs. The shared [message parser](src/parsemessage.ts) keeps affected IDs and timestamps as strings in both replay and real-time feeds. It is selected once per feed; exchanges without precision fixes use `JSON.parse` directly.

Bitvavo Market Data Pro uses different units for the same field name:

| Message                                                                                | Field                | Unit         | Decoded value |
| -------------------------------------------------------------------------------------- | -------------------- | ------------ | ------------- |
| [Trade](https://docs.bitvavo.com/docs/ws-market-data-pro-api/trades-subscription/)     | `timestamp`          | milliseconds | number        |
| Trade                                                                                  | `timestampNs`        | nanoseconds  | string        |
| [Book update](https://docs.bitvavo.com/docs/ws-market-data-pro-api/book-subscription/) | `timestamp`          | nanoseconds  | string        |
| [Get order book](https://docs.bitvavo.com/docs/ws-market-data-pro-api/get-order-book/) | `response.timestamp` | nanoseconds  | string        |

The Bitvavo parser quotes only 19-digit values in these timestamp fields. The mapper removes the last three digits, then converts the remaining microseconds to a number. Millisecond trade timestamps stay numeric. `replay({ skipDecoding: true })` keeps the original message bytes.

## Parser Helpers

All shared numeric helpers live in [src/handy.ts](src/handy.ts).

| Helper                                                          | Returns `undefined` for                                           | Use for                                                                                                                  |
| --------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `Number(value)`                                                 | never (invalid input becomes `NaN`)                               | Required fields, where invalid data should be visible in tests and debugging.                                            |
| `asNumberOrUndefined(value)`                                    | missing, `null`, `''`, `NaN`, `Infinity`, `-Infinity`             | Optional fields where `0` and negative values are real.                                                                  |
| `asNonZeroNumberOrUndefined(value)`                             | missing, `null`, `''`, `NaN`, `Infinity`, `-Infinity`, `0`        | Optional fields where `0` means no value, while negative values may be real or are checked separately.                   |
| `asPositiveNumberOrUndefined(value)`                            | missing, `null`, `''`, `NaN`, `Infinity`, `-Infinity`, `0`, `< 0` | Optional fields where only values greater than `0` are real (for example `lastPrice` or positive-only IV).               |
| `asQuoteSideOrUndefined(price, amount, allowNonPositivePrice?)` | absent side (`amount <= 0` or invalid `price`)                    | Quote sides in `book_ticker` and `option_summary`; enforces [Quote Sides](NORMALIZED_MAPPING_GUIDELINES.md#quote-sides). |

> **Warning:** never pass a field that can be `null` or `''` to bare `Number(value)`. `Number(null)` and `Number('')` both return `0`, a value the exchange never sent.

## Default Parser by Field

| Field                                         | Default parser                                                  | Notes on `0` and `< 0`                                                                                                                                                                                                              |
| --------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fundingRate`, `predictedFundingRate`, greeks | `asNumberOrUndefined`                                           | Keeps both `0` and negative values.                                                                                                                                                                                                 |
| `openInterest`, option `markPrice`            | `asNumberOrUndefined`                                           | Keeps `0`. Passes negative values through unchanged; reject or clamp negatives only if recorded data proves invalid negatives.                                                                                                      |
| `bestBidIV`, `bestAskIV`, `markIV`            | `asNonZeroNumberOrUndefined` (or `asPositiveNumberOrUndefined`) | Drops `0` sent when IV is unavailable; use `asPositiveNumberOrUndefined` if the exchange also uses a negative sentinel such as `-1` (Binance European Options).                                                                     |
| `lastPrice` on single instruments             | `asPositiveNumberOrUndefined`                                   | Drops `0` sent before the first trade.                                                                                                                                                                                              |
| Quote sides (`book_ticker`, `option_summary`) | `asQuoteSideOrUndefined(price, amount)`                         | Pass `allowNonPositivePrice = true` for spreads and combos (see [Quote Sides](NORMALIZED_MAPPING_GUIDELINES.md#quote-sides)).                                                                                                       |
| L2 `book_change` level amount                 | `Number(value)`                                                 | Add negative handling only when recorded data shows negative amounts: `Math.abs(value)` when sign marks the side (Bitfinex, Gate.io Futures), or `Math.max(0, Number(value))` when cleared levels carry negative dust (BingX Spot). |

## Quote Side Example

```ts
// Single instruments:
const bid = asQuoteSideOrUndefined(raw.bidPrice, raw.bidSize)
const ask = asQuoteSideOrUndefined(raw.askPrice, raw.askSize)

// Spreads and combos where 0 and negative prices are real:
const spreadBid = asQuoteSideOrUndefined(raw.bidPrice, raw.bidSize, true)

// In the mapped output:
bidPrice: bid?.price,
bidAmount: bid?.amount,
```

## Stateful Mapper Note

`PendingTickerInfoHelper` update methods ignore `undefined`, and `Map`-based caches (such as option `openInterest` or `markPrice`) skip storing `undefined`. When a cached field can really change to `0`, parse it with `asNumberOrUndefined` so the `0` replaces the previous non-zero value:

```ts
pendingTickerInfo.updateFundingRate(asNumberOrUndefined(message.data.fundingRate))
pendingTickerInfo.updateOpenInterest(asNumberOrUndefined(message.data.openInterest))
```
