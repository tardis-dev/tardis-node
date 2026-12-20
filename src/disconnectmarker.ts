import { isExcludedFromNormalizedOutput as isExcludedPhemexSymbol } from './mappers/phemex.ts'
import { Disconnect, Exchange, FilterForExchange } from './types.ts'

// A recorded line saying that streams restarted: those in `scope`, or every stream of the feed when it has none.
// Channel and symbol names are the ones tardis-filters uses.
export type DisconnectMarker = {
  tardisType: 'disconnect'
  reason?: Disconnect['reason']
  scope?: { channels: string[]; symbols?: string[] }[]
}

const PREFIX = Buffer.from('{"tardisType":"disconnect"')
// Exchange messages often start with `{"t` (topic, type, table, time), so one later byte keeps the comparison off ordinary lines.
const PROBE_INDEX = PREFIX.indexOf('T')

/** Whether the JSON starting at `offset` of a recorded line is a disconnect marker. */
export function isDisconnectMarker(line: Buffer, offset: number) {
  return (
    line[offset + PROBE_INDEX] === PREFIX[PROBE_INDEX] &&
    line.length >= offset + PREFIX.length &&
    PREFIX.compare(line, offset, offset + PREFIX.length) === 0
  )
}

// The symbols of one mapper's streams that a marker restarts (`undefined` for a whole channel), or nothing when it restarts none.
// Matched per scope entry and per filter, as tardis-filters selects lines: the entry names the filter's channel, and one of
// them lists no symbols or they share a symbol.
export function matchDisconnectMarker(
  exchange: Exchange,
  scope: NonNullable<DisconnectMarker['scope']>,
  filters: FilterForExchange[Exchange][]
): { symbols: string[] | undefined } | undefined {
  // tardis-filters compares Gemini symbols ignoring case and all others exactly.
  const ignoreSymbolCase = exchange === 'gemini'
  const sameSymbol = (a: string, b: string) => a === b || (ignoreSymbolCase && a.toUpperCase() === b.toUpperCase())
  const symbols = new Set<string>()

  for (const filter of filters) {
    for (const entry of scope) {
      if (!entry.channels.includes(filter.channel)) {
        continue
      }
      if (entry.symbols === undefined) {
        return { symbols: undefined }
      }
      for (const symbol of entry.symbols) {
        if (exchange === 'phemex' && isExcludedPhemexSymbol(symbol)) {
          continue
        }
        if (!filter.symbols?.length || filter.symbols.some((filterSymbol) => sameSymbol(filterSymbol, symbol))) {
          symbols.add(symbol)
        }
      }
    }
  }

  return symbols.size > 0 ? { symbols: [...symbols] } : undefined
}
