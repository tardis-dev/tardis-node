# Exchange Numeric Field Mapping

How to parse exchange numbers in TypeScript mappers and keep large integers exact before mapping. For what `0`, `< 0`, and missing values mean on each normalized field, see [Missing, Zero and Negative Values](NORMALIZED_MAPPING_GUIDELINES.md#missing-zero-and-negative-values).

## Choosing a Parser

Choose the parser from the normalized field type in [src/types.ts](src/types.ts) and the helpers in [src/handy.ts](src/handy.ts):

| Normalized field                                 | Parser                                  | If missing, `null`, `""`, or non-finite |
| ------------------------------------------------ | --------------------------------------- | --------------------------------------- |
| `number` (trade price/amount, L2 levels, strike) | `Number(value)`                         | wrong result (`0` or `NaN`)             |
| `number \| undefined`, `0` and `< 0` can be real | `asNumberOrUndefined(value)`            | `undefined`                             |
| `number \| undefined`, only `> 0` is real        | `asPositiveNumberOrUndefined(value)`    | `undefined` (also for `0` and `< 0`)    |
| Bid or ask pair (price and amount)               | `asQuoteSideOrUndefined(price, amount)` | `undefined` side                        |

> **Warning:** never pass a field that can be missing, `null`, or `""` to `Number(value)`. `Number(null)` and `Number("")` return `0` (creating a value the exchange never sent), and `Number(undefined)` returns `NaN`.

For spreads and combos where `0` and negative prices are real, pass a module-level `{ allowNonPositivePrice: true }` option (see [src/mappers/deribit.ts](src/mappers/deribit.ts)). For partial ticker updates, merge incoming fields into cached state before validating a side.

## Negative L2 Amounts

Never emit a negative L2 amount. When recorded data shows negative amounts:

- If the sign marks the book side, emit `Math.abs(value)` on that side.
- If removed levels arrive as tiny negative numbers, emit `Math.max(0, Number(value))` so `0` removes the level. `OrderBook` also treats `amount <= 0` as removal.

## Cached State

`PendingTickerInfoHelper` ignores `undefined` and timestamps older than the pending one; `Map`-based caches ignore `undefined`. When a cached field can drop to `0`, parse it with `asNumberOrUndefined` so `0` replaces the previous value:

```ts
pendingTickerInfo.updateOpenInterest(asNumberOrUndefined(message.data.openInterest))
```

## Precision Before Mapping

Integers above `Number.MAX_SAFE_INTEGER` lose digits during `JSON.parse`, before a mapper runs. For exchanges with affected IDs or nanosecond timestamps, the shared [message parser](src/parsemessage.ts) keeps those fields as strings in both replay and real-time feeds; other exchanges use `JSON.parse` directly. `replay({ skipDecoding: true })` preserves the original message bytes.
