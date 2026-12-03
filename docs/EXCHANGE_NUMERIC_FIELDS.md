# Exchange Numeric Field Mapping

How to parse exchange numbers in TypeScript mappers and keep large integers exact before mapping. For what `0`, `< 0`, and missing values mean on each normalized field, see [Missing, Zero and Negative Values](NORMALIZED_MAPPING_GUIDELINES.md#missing-zero-and-negative-values).

## Choosing a Parser

Choose the parser from the normalized field type in [src/types.ts](../src/types.ts) and the helpers in [src/handy.ts](../src/handy.ts):

| Normalized field                                 | Parser                                  | If missing, `null`, `""`/blank, or non-finite |
| ------------------------------------------------ | --------------------------------------- | --------------------------------------------- |
| `number` (trade price/amount, L2 levels, strike) | `Number(value)`                         | wrong result (`0` or `NaN`)                   |
| `number \| undefined`, `0` and `< 0` are real    | `asNumberOrUndefined(value)`            | `undefined` (`-0` normalized to `0`)          |
| `number \| undefined`, `>= 0` is real            | `asNonNegativeNumberOrUndefined(value)` | `undefined` (also for `< 0`)                  |
| `number \| undefined`, only `> 0` is real        | `asPositiveNumberOrUndefined(value)`    | `undefined` (also for `0` and `< 0`)          |
| Bid or ask pair (price and amount)               | `asQuoteSideOrUndefined(price, amount)` | `undefined` side                              |

> **Warning:** never pass a field that can be missing, `null`, or `""` to `Number(value)`. `Number(null)` and `Number("")` return `0` (creating a value the exchange never sent), and `Number(undefined)` returns `NaN`.

For spreads and combos, where `0` and negative prices are real, pass `{ allowNonPositivePrice: true }` to `asQuoteSideOrUndefined` (see [src/mappers/deribit.ts](../src/mappers/deribit.ts)) and use `asNumberOrUndefined` for scalar prices (`lastPrice`, `markPrice`).

## Cached State

`PendingTickerInfoHelper` setters skip `undefined` and `null`, so a missing field in a partial message keeps the cached value; guard `Map` caches the same way for partial numeric updates (full ticker snapshots still replace the cached object so an empty quote side clears). When a cached field can drop to `0`, parse it with `asNonNegativeNumberOrUndefined` (or `asNumberOrUndefined` when negative values are real) so `0` replaces the previous value:

```ts
pendingTickerInfo.updateOpenInterest(asNonNegativeNumberOrUndefined(message.data.openInterest))
```

## Precision Before Mapping

Integers above `Number.MAX_SAFE_INTEGER` lose digits during `JSON.parse`, before a mapper runs. For exchanges with affected IDs or nanosecond timestamps, the shared [message parser](../src/parsemessage.ts) keeps those fields as strings in both replay and real-time feeds; other exchanges use `JSON.parse` directly. `replay({ skipDecoding: true })` preserves the original message bytes.
