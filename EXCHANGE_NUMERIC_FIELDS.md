# Exchange Numeric Field Mapping

How to parse exchange numbers in TypeScript mappers. [NORMALIZED_MAPPING_GUIDELINES.md](NORMALIZED_MAPPING_GUIDELINES.md) describes what each normalized field means.

These defaults apply to new and modified mappers. Before choosing a parser, confirm the exchange contract for the field against official docs and recorded data: is `0` or a negative value a real market value, or does the exchange use it to mean "no value"?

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

## Parser Helpers

All shared numeric helpers live in [src/handy.ts](src/handy.ts). New and modified mappers use two optional numeric parsers plus the quote-side pair helper:

| Helper                                            | Returns `undefined` for                                           | Use for                                                                                                                  |
| ------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `Number(value)`                                   | never (invalid input becomes `NaN`)                               | Required fields, where invalid data should be visible in tests and debugging.                                            |
| `asNumberOrUndefined(value)`                      | missing, `null`, `''`, `NaN`, `Infinity`, `-Infinity`             | Optional fields where `0` and negative values are real.                                                                  |
| `asPositiveNumberOrUndefined(value)`              | missing, `null`, `''`, `NaN`, `Infinity`, `-Infinity`, `0`, `< 0` | Optional fields where only values greater than `0` are real (for example `lastPrice`, IV, `underlyingPrice`).            |
| `asQuoteSideOrUndefined(price, amount, options?)` | absent side (`amount <= 0` or invalid `price`)                    | Quote sides in `book_ticker` and `option_summary`; enforces [Quote Sides](NORMALIZED_MAPPING_GUIDELINES.md#quote-sides). |

`asNonZeroNumberOrUndefined(value)` is a legacy helper kept for untouched older mappers (including historical option greeks where negative values were valid while `0` acted as a sentinel). Do not use it in new or modified mappers.

> **Warning:** never pass a field that can be `null` or `''` to bare `Number(value)`. `Number(null)` and `Number('')` both return `0`, a value the exchange never sent (for example HTX `estimated_rate: null` or Gate.io `book_ticker` `a: ''`).

## Default Parser by Field

| Field                                                 | Default parser                          | Notes on `0` and `< 0`                                                                                                           |
| ----------------------------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `fundingRate`, `predictedFundingRate`, greeks         | `asNumberOrUndefined`                   | Keeps both `0` and negative values.                                                                                              |
| `openInterest`, option `markPrice`                    | `asNumberOrUndefined`                   | Keeps `0`. Passes negative values through unchanged; clamp or reject only if recorded data shows bad negatives.                  |
| `bestBidIV`, `bestAskIV`, `markIV`, `underlyingPrice` | `asPositiveNumberOrUndefined`           | Drops `0` and negative sentinels (such as Binance `-1.0`).                                                                       |
| `lastPrice` on non-spread instruments                 | `asPositiveNumberOrUndefined`           | Drops `0` sent before the first trade.                                                                                           |
| Quote sides (`book_ticker`, `option_summary`)         | `asQuoteSideOrUndefined(price, amount)` | Pass `{ allowNonPositivePrice: true }` for spreads and combos (see [Quote Sides](NORMALIZED_MAPPING_GUIDELINES.md#quote-sides)). |
| L2 `book_change` level amount                         | `Number(value)`                         | See L2 negative-amount note below.                                                                                               |

**L2 negative amounts:** add negative-amount handling only when recorded data shows negative values:

- If the sign encodes the book side (Bitfinex, Gate.io Futures), emit `Math.abs(value)` on that side.
- If the exchange emits negative floating-point dust on cleared levels (BingX Spot), clamp with `Math.max(0, Number(value))` so `0` removes the level. `OrderBook` also treats `amount <= 0` as removal as a safety net against corrupted or historical inputs.

## Quote Side Example

```ts
// Non-spread instruments:
const bid = asQuoteSideOrUndefined(raw.bidPrice, raw.bidSize)
const ask = asQuoteSideOrUndefined(raw.askPrice, raw.askSize)

// Spreads and combos where 0 and negative prices are real (reuse a module-level const):
const ALLOW_NON_POSITIVE_PRICE = { allowNonPositivePrice: true } as const
const spreadBid = asQuoteSideOrUndefined(raw.bidPrice, raw.bidSize, ALLOW_NON_POSITIVE_PRICE)

const ticker = {
  bidPrice: bid?.price,
  bidAmount: bid?.amount,
  askPrice: ask?.price,
  askAmount: ask?.amount
}
```

## Stateful Mapper Note

- `PendingTickerInfoHelper` update methods ignore `undefined` (leaving the previous cached value unchanged — a cached field cannot be cleared to `undefined`), and `updateTimestamp` ignores timestamps older than the last emitted timestamp to keep output monotonic.
- `Map`-based caches (such as option `openInterest` or `markPrice`) typically skip storing `undefined`.

When a cached field can legitimately change to `0`, parse it with `asNumberOrUndefined` so the `0` replaces the previous non-zero value:

```ts
pendingTickerInfo.updateFundingRate(asNumberOrUndefined(message.data.fundingRate))
pendingTickerInfo.updateOpenInterest(asNumberOrUndefined(message.data.openInterest))
```
