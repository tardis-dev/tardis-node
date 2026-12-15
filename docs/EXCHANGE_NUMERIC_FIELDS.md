# Exchange Numeric Field Mapping

Use [ticker setters](#cached-state) for derivative tickers. For other fields, choose a parser by [what zero and negative values mean](NORMALIZED_MAPPING_GUIDELINES.md#missing-zero-and-negative-values).

## Choosing a Parser

| Valid input                  | Parser                           |
| ---------------------------- | -------------------------------- |
| Required, guaranteed numeric | `Number`                         |
| Any finite number            | `asNumberOrUndefined`            |
| Zero or positive             | `asNonNegativeNumberOrUndefined` |
| Positive only                | `asPositiveNumberOrUndefined`    |
| Bid or ask price and amount  | `asQuoteSideOrUndefined`         |

`Number` turns null and blank strings into zero. Use the optional parsers for fields that can be absent or invalid. The optional parsers return `0` for `-0` when zero is valid.

For quotes, pass price first and amount second. For instruments that can trade at zero or below, pass `{ allowNonPositivePrice: true }` as the third argument.

## Cached State

Keep one [pending ticker](../src/mappers/mapper.ts) per symbol.

- Pass numbers and numeric strings directly to the setters. For percentages or fixed-point values, pass the divisor as the `scale` option. If another cache stores the field first, validate it before writing.
- For instruments that can trade at zero or below, pass a symbol predicate as the `allowNonPositivePrice` option to the `PendingTickerInfoHelper` constructor. It runs once per symbol and applies to last and mark prices. The index must be positive.
- Since formats, units and precision can vary within one message, decode timestamps in the mapper and pass `Date` objects to `updateTimestamp` and `updateFundingTimestamp`. Both setters ignore invalid dates.
- Skip missing or blank inputs and convert millisecond strings to numbers before constructing a `Date`. Use `asPositiveNumberOrUndefined` when zero means no time.
- A numeric setter returns `true` for any valid input, including a repeat. Only a change in a number or funding time sets `hasChanged()`. Taking a snapshot resets the flag and retains the values.
- If the first snapshot has no event time, subsequent rows keep its receipt time as `timestamp` until a later event advances it. Each row has its own `localTimestamp`.

## Precision Before Mapping

For integers above `Number.MAX_SAFE_INTEGER`, preserve the original digits as strings in the [message parser](../src/parsemessage.ts). Precision lost during JSON decoding cannot be recovered in a mapper.
