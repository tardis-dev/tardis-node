# Exchange Numeric Field Mapping

How to parse exchange numbers in TypeScript mappers and keep large integers exact before mapping. For what `0`, `< 0`, and missing values mean on each normalized field, see [Missing, Zero and Negative Values](NORMALIZED_MAPPING_GUIDELINES.md#missing-zero-and-negative-values).

## Choosing a Parser

For `derivative_ticker`, pass raw numeric fields to the [ticker setters](#cached-state). For other fields, use the table below.

Choose the parser from the normalized field type in [src/types.ts](../src/types.ts) and the helpers in [src/handy.ts](../src/handy.ts):

| Normalized field                                 | Parser                                  | If missing, `null`, `""`, or non-finite |
| ------------------------------------------------ | --------------------------------------- | --------------------------------------- |
| `number` (trade price/amount, L2 levels, strike) | `Number(value)`                         | wrong result (`0` or `NaN`)             |
| `number \| undefined`, `0` is real               | `asNumberOrUndefined(value)`            | `undefined`                             |
| `number \| undefined`, only `>= 0` is real       | `asNonNegativeNumberOrUndefined(value)` | `undefined` (also for `< 0`)            |
| `number \| undefined`, only `> 0` is real        | `asPositiveNumberOrUndefined(value)`    | `undefined` (also for `0` and `< 0`)    |
| Bid or ask pair (price and amount)               | `asQuoteSideOrUndefined(price, amount)` | `undefined` side                        |

> **Warning:** never pass a field that can be missing, `null`, or `""` to `Number(value)`. `Number(null)` and `Number("")` return `0` (creating a value the exchange never sent), and `Number(undefined)` returns `NaN`.

For spreads and combos, where `0` and negative prices are real, pass `{ allowNonPositivePrice: true }` (see [src/mappers/deribit.ts](../src/mappers/deribit.ts)).

## Cached State

The six numeric setters in [mapper.ts](../src/mappers/mapper.ts) parse exchange strings and numbers. Pass the original field directly. For fixed-point values and percentages, supply the divisor as `scale`. Parsing first prevents a blank or null from becoming zero during division.

```ts
pendingTickerInfo.updateOpenInterest(message.data.openInterest)
pendingTickerInfo.updateFundingRate(message.funding_rate, { scale: 100 })
```

Open interest accepts zero. Both funding rates accept signed values. Prices must be positive unless the instrument can trade at zero or below. In that case pass `{ allowNonPositivePrice: true }` to `getPendingTickerInfo` consistently for that symbol. This choice applies to last and mark prices from the first lookup onward. The index must still be positive.

An invalid or missing field leaves the previous value intact. Handle explicit withdrawals in the exchange mapper. For example, [Delta](../src/mappers/delta.ts) clears its prediction on a reported `null` at settlement and keeps it when the field is omitted.

A setter returns `true` for any accepted input, including a repeat, so a mapper can update the exchange timestamp. Only a change marks the ticker for emission. If a mapper keeps a separate cache, validate the raw input before writing to that cache.

## Precision Before Mapping

Integers above `Number.MAX_SAFE_INTEGER` lose digits during `JSON.parse`, before a mapper runs. For exchanges with affected IDs or nanosecond timestamps, the shared [message parser](../src/parsemessage.ts) keeps those fields as strings in both replay and real-time feeds; other exchanges use `JSON.parse` directly. `replay({ skipDecoding: true })` preserves the original message bytes.
