import type { DisconnectScope } from '../types.ts'
import type { PendingTickerInfoHelper } from './mapper.ts'

type SymbolCache = Map<string, unknown> | Set<string> | Record<string, unknown>

// Most caches use normalized symbols. Some keep the original spelling (e.g. kPEPE or a Deribit decimal strike).
export function resetBySymbol(...caches: SymbolCache[]) {
  return (scope: readonly DisconnectScope[], filterSymbol?: (symbol: string, channel: string) => string) => {
    for (const { channels, symbols } of scope) {
      const affected = symbols && new Set(symbols.map((symbol) => symbol.toUpperCase()))
      function matches(key: string) {
        if (!affected) return true
        if (!filterSymbol) return affected.has(key.toUpperCase())
        return channels.some((channel) => affected.has(filterSymbol(key, channel).toUpperCase()))
      }

      for (const cache of caches) {
        const collection = cache instanceof Map || cache instanceof Set
        if (!affected && collection) {
          cache.clear()
          continue
        }
        for (const key of collection ? cache.keys() : Object.keys(cache)) {
          if (!matches(key)) continue
          if (collection) cache.delete(key)
          else delete cache[key]
        }
      }
    }
  }
}

export function resetChannel(cache: SymbolCache, channel: string, filterSymbol?: (symbol: string) => string) {
  const reset = resetBySymbol(cache)
  return (scope: readonly DisconnectScope[]) =>
    reset(
      scope.filter((entry) => entry.channels.includes(channel)),
      filterSymbol
    )
}

export function resetTogether(...resets: ((scope: readonly DisconnectScope[]) => void)[]) {
  return (scope: readonly DisconnectScope[]) => {
    for (const reset of resets) reset(scope)
  }
}

export function resetChannelIds(ids: Map<number, string>) {
  return (scope: readonly DisconnectScope[]) => {
    for (const { symbols } of scope) {
      if (!symbols) return ids.clear()
      const affected = new Set(symbols)
      for (const [id, symbol] of ids) {
        if (affected.has(symbol)) ids.delete(id)
      }
    }
  }
}

// A shared index invalidates every pending contract that incorporated it. A contract gap
// must leave the index available to its siblings.
export function resetWithIndex(
  tickers: PendingTickerInfoHelper,
  prices: Map<string, unknown>,
  channel: string,
  indexSymbol: (symbol: string) => string,
  priceSymbol?: (symbol: string) => string
) {
  return resetTogether(
    (scope) => tickers.reset(scope, (symbol, source) => (source === channel ? indexSymbol(symbol) : symbol)),
    resetChannel(prices, channel, priceSymbol)
  )
}

export function resetWithSymbols(reset: (scope: readonly DisconnectScope[]) => void, normalize: (symbol: string) => string) {
  return (scope: readonly DisconnectScope[]) =>
    reset(scope.map(({ channels, symbols }) => ({ channels, symbols: symbols?.map(normalize) })))
}

export const bitfinexPair = (symbol: string) => symbol.replace(/^(?:deriv:)?t(?=[A-Z0-9])/, '')
export const deltaContract = (symbol: string) => symbol.replace(/^MARK:/, '')
