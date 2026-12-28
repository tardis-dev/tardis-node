import { toNormalizedSymbols, upperCaseSymbols } from './handy.ts'
import { Mapper, MapperFactory } from './mappers/mapper.ts'
import { isExcludedFromNormalizedOutput as isExcludedPhemexSymbol } from './mappers/phemex.ts'
import { Disconnect, Exchange, FilterForExchange } from './types.ts'

// A missing scope means the entire feed restarted. Channels and symbols use the same names as replay filters.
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

// Reset one mapper at a time so consumers can stop before the next one runs.
// A mapper without `reset` is created again in real time: otherwise a ticker would repeat old prices while the connection that sends
// them is down. Its values from other connections are missing until they are sent again. Replay keeps the mapper and those values, and
// returns the next ticker even when it did not change.
export function* restartScopedStreams(
  exchange: Exchange,
  symbols: string[] | undefined,
  mappers: Mapper<any, any>[],
  normalizers: MapperFactory<any, any>[],
  scope: NonNullable<DisconnectMarker['scope']>,
  createMapper?: (normalizer: MapperFactory<any, any>) => Mapper<any, any>
) {
  for (const [mapperIndex, mapper] of mappers.entries()) {
    const restart = matchScope(exchange, scope, mapper.getFilters(symbols ?? []))
    if (restart !== undefined) {
      if (mapper.reset !== undefined) {
        mapper.reset(restart.symbols)
      } else if (createMapper !== undefined) {
        mappers[mapperIndex] = createMapper(normalizers[mapperIndex])
      } else {
        // The mapper knows which streams feed each ticker. An index price, for example, disconnects under its own name.
        // Tickers are kept by upper-case symbol, while Backpack records kPEPE_USDC_PERP.
        mapper.pendingTickerInfoHelper?.repeatNext((symbol) => matchScope(exchange, scope, mapper.getFilters([symbol]), true) !== undefined)
      }
      yield { symbols: restart.symbols && toNormalizedSymbols(exchange, restart.symbols), dataType: normalizers[mapperIndex].dataType }
    }
  }
}

// Match each channel with its own symbols. No match returns undefined, a whole channel returns { symbols: undefined }.
function matchScope(
  exchange: Exchange,
  scope: NonNullable<DisconnectMarker['scope']>,
  filters: FilterForExchange[Exchange][],
  // Replay requests match Gemini symbols ignoring case, all others exactly.
  ignoreSymbolCase = exchange === 'gemini'
): { symbols: string[] | undefined } | undefined {
  const symbols = new Set<string>()

  for (const filter of filters) {
    let filterSymbols: Set<string> | undefined
    for (const entry of scope) {
      if (!entry.channels.includes(filter.channel)) {
        continue
      }
      if (entry.symbols === undefined) {
        return { symbols: undefined }
      }
      if (filter.symbols?.length) {
        filterSymbols ??= new Set(ignoreSymbolCase ? upperCaseSymbols(filter.symbols) : filter.symbols)
      }
      for (const symbol of entry.symbols) {
        if (exchange === 'phemex' && isExcludedPhemexSymbol(symbol)) {
          continue
        }
        if (filterSymbols === undefined || filterSymbols.has(ignoreSymbolCase ? symbol.toUpperCase() : symbol)) {
          symbols.add(symbol)
        }
      }
    }
  }

  return symbols.size > 0 ? { symbols: [...symbols] } : undefined
}
