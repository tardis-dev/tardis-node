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

Pass the price and amount to `asQuoteSideOrUndefined` exactly as they appear in the message. A missing amount field keeps a positive price without an amount. A null, blank or zero amount clears the side. Set `allowNonPositivePrice` only for markets that quote at zero or below.

## Cached State

Keep one [pending ticker](../src/mappers/mapper.ts) per symbol.

- Pass numbers and numeric strings directly to the setters. For percentages or fixed-point values, pass the divisor as the `scale` option. If another cache stores the field first, validate it before writing.
- For instruments that can trade at zero or below, pass a symbol predicate as the `allowNonPositivePrice` option to the `PendingTickerInfoHelper` constructor. It runs once per symbol and applies to last and mark prices. The index must be positive.
- Decode each timestamp in the mapper because units and formats can vary within a message. Convert millisecond strings to numbers before constructing a `Date`. Both `updateTimestamp` and `updateFundingTimestamp` ignore invalid dates and times at or before the Unix epoch.
- Derive a settlement time only from a valid event time after the Unix epoch. Only skip the rate itself if the feed uses the missing time to signal that funding does not apply.
- Numeric setters and `updateFundingTimestamp` return `true` for any valid input, including a repeat. Only a change in a number or funding time sets `hasChanged()`, except that the first valid input after `repeatNext()` always sets it. Taking a snapshot resets the flag and retains the values.
- If the first snapshot has no event time, subsequent rows keep its receipt time as `timestamp` until a later event advances it. Each row has its own `localTimestamp`.

## Precision Before Mapping

For integers above `Number.MAX_SAFE_INTEGER`, preserve the original digits as strings in the [message parser](../src/parsemessage.ts). Precision lost during JSON decoding cannot be recovered in a mapper.
