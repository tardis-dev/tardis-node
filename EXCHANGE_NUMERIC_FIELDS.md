# Exchange Numeric Field Mapping

How to parse exchange numbers in TypeScript mappers and preserve precision before mapping. For what `0`, `< 0`, `undefined`, and quote sides mean on each normalized field, see [Missing, Zero and Negative Values](NORMALIZED_MAPPING_GUIDELINES.md#missing-zero-and-negative-values).

## Parser Helpers

Use built-in `Number(value)` for required numeric fields, and the three shared helpers in [src/handy.ts](src/handy.ts) for optional fields and paired quote sides:

| Parser                                            | Source         | Returns `undefined` for                                           | Use for                                                                              |
| ------------------------------------------------- | -------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `Number(value)`                                   | built-in JS    | never (invalid input becomes `NaN`)                               | Required fields (trade price/amount, L2 levels), so bad input surfaces in tests.     |
| `asNumberOrUndefined(value)`                      | `src/handy.ts` | missing, `null`, `''`, `NaN`, `Infinity`, `-Infinity`             | Optional fields where `0` and negative values are real (funding, OI, greeks, mark).  |
| `asPositiveNumberOrUndefined(value)`              | `src/handy.ts` | missing, `null`, `''`, `NaN`, `Infinity`, `-Infinity`, `0`, `< 0` | Optional fields where only `> 0` is real (`lastPrice`, IV, `underlyingPrice`).       |
| `asQuoteSideOrUndefined(price, amount, options?)` | `src/handy.ts` | absent side (`amount <= 0` or invalid `price`)                    | Paired quote sides in `book_ticker` and `option_summary` (with both price and size). |

> **Warning:** never pass an optional field that can be `null` or `''` to bare `Number(value)`. `Number(null)` and `Number('')` both return `0`, fabricating a market value the exchange never sent.

## Real Exchange Examples

| Recorded exchange payload                                | Market meaning                      | Parser                                                           | Normalized output                             |
| -------------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------- | --------------------------------------------- |
| HTX `funding_rate`: `"estimated_rate": null`             | Not published                       | `asNumberOrUndefined`                                            | `predictedFundingRate: undefined` (not `0`)   |
| OKX options: `"open_interest": "0"`, `"delta": "-∞"`     | Real zero OI; non-finite delta      | `asNumberOrUndefined`                                            | `openInterest: 0`, `delta: undefined`         |
| Binance options: `"d": "1", "g": "0", "b": "-1.0"`       | Deep ITM zero gamma; unavailable IV | `asNumberOrUndefined` (greeks), `asPositiveNumberOrUndefined` IV | `delta: 1, gamma: 0`, `bestBidIV: undefined`  |
| CryptoFacilities `ticker`: `"last": 0`                   | No trade yet                        | `asPositiveNumberOrUndefined`                                    | `lastPrice: undefined`                        |
| Binance `REU` `"0.00000000"` / Gate.io `a: ""`           | Empty ask side                      | `asQuoteSideOrUndefined(price, amount)`                          | `askPrice: undefined`, `askAmount: undefined` |
| Kraken V2 `ticker`: `bid: 293.44, bid_qty: 0`            | Stale price on empty bid side       | `asQuoteSideOrUndefined(price, amount)`                          | `bidPrice: undefined`, `bidAmount: undefined` |
| Deribit spread: `best_bid_price: 0, best_bid_amount: 6k` | Valid zero-price spread quote       | `asQuoteSideOrUndefined(p, a, ALLOW_NON_POSITIVE_PRICE)`         | `bidPrice: 0`, `bidAmount: 6000`              |
| Huobi options: `mark_price: 0, delta: 0, bid_one: 57.98` | Unpriced model (exchange-specific)  | Gate greeks on `markPrice !== undefined`                         | `markPrice: undefined`, `delta: undefined`    |

For spreads and combos where `0` and negative prices are valid, reuse a module-level options object to avoid per-message allocations (see [src/mappers/deribit.ts](src/mappers/deribit.ts) and [src/mappers/kraken.ts](src/mappers/kraken.ts)):

```ts
const ALLOW_NON_POSITIVE_PRICE = { allowNonPositivePrice: true } as const
const bid = asQuoteSideOrUndefined(data.best_bid_price, data.best_bid_amount, ALLOW_NON_POSITIVE_PRICE)
```

For feeds that send partial ticker updates (such as Bitvavo, where omitted fields keep the previous cached value), merge incoming fields into cached state before validating a side. For price-only BBO feeds without sizes (such as Polymarket), validate the price range directly and leave amounts `undefined`.

## L2 Negative Amounts

Add negative-amount handling only when recorded data shows negative L2 sizes:

- If the sign encodes the book side (Bitfinex, Gate.io Futures), emit `Math.abs(value)` on that side.
- If the exchange emits negative floating-point dust on cleared levels (BingX Spot), clamp with `Math.max(0, Number(value))` so `0` removes the level. `OrderBook` also treats `amount <= 0` as removal as a safety net against corrupted or historical inputs.

## Stateful Mapper Note

- `PendingTickerInfoHelper` update methods ignore `undefined` (leaving the previous cached value unchanged — a cached field cannot be cleared to `undefined`), and `updateTimestamp` ignores timestamps older than the current pending timestamp (`_pendingTicker.timestamp`) to keep output monotonic.
- `Map`-based caches (such as option `openInterest` or `markPrice`) typically skip storing `undefined`.

When a cached field can legitimately change to `0`, parse it with `asNumberOrUndefined` so `0` replaces the previous non-zero value:

```ts
pendingTickerInfo.updateFundingRate(asNumberOrUndefined(message.data.fundingRate))
pendingTickerInfo.updateOpenInterest(asNumberOrUndefined(message.data.openInterest))
```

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
