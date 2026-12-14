# Exchange Numeric Field Mapping

For `derivative_ticker`, start with [Cached State](#cached-state). For other outputs, choose a parser by the [meaning of the field](NORMALIZED_MAPPING_GUIDELINES.md#missing-zero-and-negative-values).

## Choosing a Parser

| Normalized field                                 | Parser                                  | If missing, `null`, `""`, or non-finite |
| ------------------------------------------------ | --------------------------------------- | --------------------------------------- |
| `number` (trade price/amount, L2 levels, strike) | `Number(value)`                         | wrong result (`0` or `NaN`)             |
| `number \| undefined`, any finite number         | `asNumberOrUndefined(value)`            | `undefined`                             |
| `number \| undefined`, only `>= 0` is real       | `asNonNegativeNumberOrUndefined(value)` | `undefined` (also for `< 0`)            |
| `number \| undefined`, only `> 0` is real        | `asPositiveNumberOrUndefined(value)`    | `undefined` (also for `0` and `< 0`)    |
| Bid or ask pair (price and amount)               | `asQuoteSideOrUndefined(price, amount)` | `undefined` side                        |

> **Warning:** never pass a field that can be missing, `null`, or `""` to `Number(value)`. `Number(null)` and `Number("")` return `0` (creating a value the exchange never sent), and `Number(undefined)` returns `NaN`.

For a quote side that can trade at zero or below, call `asQuoteSideOrUndefined(price, amount, { allowNonPositivePrice: true })`. The amount must still be positive.

## Cached State

Keep one `PendingTickerInfoHelper` per exchange mapper. Each symbol has its own [pending ticker](../src/mappers/mapper.ts). Its fields start as `undefined` and survive between messages.

### Numbers

Pass the original field directly to the setter. It validates numbers and numeric strings before converting units. Use `scale` as a divisor only when the feed requires it. For example, [Delta India](../src/mappers/delta_india.ts) sends `0.01` for 0.01%, so `{ scale: 100 }` produces `0.0001`.

```ts
ticker.updateFundingRate(message.fr, { scale: 100 })
```

- Open interest accepts zero. Both funding rates accept zero and negative values. The index must be positive.
- Last and mark prices must be positive by default. For markets with signed prices, configure the helper once, e.g. `new PendingTickerInfoHelper({ allowNonPositivePrice: isCombo })`. The predicate runs when a symbol first enters the cache. See [Deribit](../src/mappers/deribit.ts).
- Missing, blank or invalid input leaves the previous value intact.
- If a separate map stores a value before it reaches a ticker, validate it before writing to that map.

### Times

Pass a `Date` to `updateTimestamp` and `updateFundingTimestamp`. The mapper knows the unit and format of each exchange field. [Backpack](../src/mappers/backpack.ts) requires both numeric fields in the same message. The event time (`E`) is in microseconds and the funding time (`n`) is in milliseconds.

```ts
ticker.updateTimestamp(fromMicroSecondsToDate(mark.E))
ticker.updateFundingTimestamp(new Date(mark.n))
```

If a time field can be absent, null or blank, skip those inputs before conversion. Convert millisecond strings to numbers before constructing the date. For ISO strings with microseconds, use `parseISODateWithMicroseconds`. If parsing can fail, check `Number.isFinite(date.getTime())` before calling the setter. The shared ticker assumes a valid date.

### When to emit

A numeric setter returns `true` for a valid input, even if it repeats the previous value. Use that result when a valid observation should advance the event time, as on [OKX](../src/mappers/okex.ts). Use `hasChanged()` to decide whether to emit on a channel chosen by the mapper.

```ts
if (ticker.hasChanged()) {
  yield ticker.getSnapshot(localTimestamp)
}
```

A change in a numeric field or the funding time marks the ticker as changed. An event time alone does not. Taking a snapshot resets the change flag and keeps the values, including the event time. If no event time has been set by the first snapshot, the ticker stores that snapshot’s local time. For example, if open interest moves from `42` to `"0"` on a cache-only channel, the next emitting channel publishes `0` even if its own price repeats.

## Precision Before Mapping

Integers above `Number.MAX_SAFE_INTEGER` lose digits during `JSON.parse`, before a mapper runs. For exchanges with affected IDs or nanosecond timestamps, the shared [message parser](../src/parsemessage.ts) keeps those fields as strings in both replay and real-time feeds; other exchanges use `JSON.parse` directly. `replay({ skipDecoding: true })` preserves the original message bytes.
