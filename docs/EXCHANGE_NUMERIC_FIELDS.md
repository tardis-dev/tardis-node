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

`Number` turns null and blank strings into zero. Use the optional parsers for fields that can be absent or invalid. Enable `allowNonPositivePrice` only for instruments that can trade at zero or below.

## Cached State

Keep one [pending ticker](../src/mappers/mapper.ts) per symbol.

- Pass raw numeric fields to the setters. Use `scale` as a divisor for percentages or fixed-point values. If another cache stores the field first, validate it before writing.
- Set the price rule per symbol. It applies to last and mark prices. The index must be positive.
- Decode timestamps in the mapper using each field’s format, unit and precision. Pass valid `Date` values to the ticker.
- A numeric setter returns `true` for any valid input, including a repeat. Only a change in a number or funding time sets `hasChanged()`. Taking a snapshot resets the flag and retains the values.

## Precision Before Mapping

For integers above `Number.MAX_SAFE_INTEGER`, preserve the original digits as strings in the [message parser](../src/parsemessage.ts). Precision lost during JSON decoding cannot be recovered in a mapper.
