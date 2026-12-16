import {
  asNonNegativeNumberOrUndefined,
  asNumberOrUndefined,
  asPositiveNumberOrUndefined,
  type NumericInput,
  type NumericOptions
} from '../handy.ts'
import { DerivativeTicker, Exchange, FilterForExchange, NormalizedData, Trade } from '../types.ts'

export type Mapper<T extends Exchange, U extends NormalizedData> = {
  canHandle: (message: any) => boolean

  map(message: any, localTimestamp: Date): IterableIterator<U> | undefined

  /**
   * Returns the channel filters this mapper needs for the requested symbols.
   *
   * Replay and streaming pass `[]` when no symbols are requested; `[]` means all symbols.
   * Every returned filter carries a `symbols` array: the requested symbols, or their
   * channel-specific identifiers. Do not narrow them by instrument type; `map` decides output.
   */
  getFilters: (symbols?: string[]) => FilterForExchange[T][]
}

export type MapperFactory<T extends Exchange, U extends NormalizedData> = ((exchange: T, localTimestamp: Date) => Mapper<T, U>) & {
  getLatest?: (exchange: T) => Mapper<T, U>
  getSwitchDates?: (exchange: T) => readonly Date[]
}

export type IdentifiedTrade = Trade & { id: string }

// Bullish and Hyperliquid send recent trades in chronological order for one market.
// Partial reconnects keep the mapper. A fresh mapper skips the initial history.
export class RecentTrades {
  private readonly _markets = new Map<string, { time: number; recovered?: Set<string> }>()

  acceptUpdate(trade: IdentifiedTrade) {
    const time = trade.timestamp.valueOf()
    const market = this._markets.get(trade.symbol)
    if (!market) {
      this._markets.set(trade.symbol, { time })
    } else if (time > market.time) {
      market.time = time
    } else if (market.recovered?.has(`${time}:${trade.id}`)) {
      // A live update can repeat the end of the last snapshot.
      return false
    }
    return true
  }

  *recover(trades: IdentifiedTrade[]) {
    if (!trades.length) return
    const symbol = trades[0].symbol
    const market = this._markets.get(symbol)
    if (!market || trades.at(-1)!.timestamp.valueOf() <= market.time) return
    if (trades.some((t, i) => t.symbol !== symbol || (i > 0 && !(t.timestamp >= trades[i - 1].timestamp)))) return

    // Keep only recovered IDs in this snapshot. Compare the entire batch to the
    // previous time so several fills from the same new block survive together.
    const since = market.time
    const recovered = new Set<string>()
    for (const trade of trades) {
      const time = trade.timestamp.valueOf()
      const key = `${time}:${trade.id}`
      if (recovered.has(key)) continue
      if (time > since) {
        market.time = time
        recovered.add(key)
        yield trade
      } else if (market.recovered?.has(key)) {
        recovered.add(key)
      }
    }
    market.recovered = recovered
  }
}

export class PendingTickerInfoHelper {
  private readonly _pendingTickers: Map<string, PendingDerivativeTickerInfo> = new Map()

  // The price rule is fixed when a symbol first enters this mapper's cache.
  constructor(private readonly _options?: { allowNonPositivePrice: (symbol: string) => boolean }) {}

  public getPendingTickerInfo(symbol: string, exchange: Exchange) {
    let pendingTickerInfo = this._pendingTickers.get(symbol)
    if (pendingTickerInfo === undefined) {
      const allowNonPositivePrice = this._options?.allowNonPositivePrice(symbol) ?? false
      pendingTickerInfo = new PendingDerivativeTickerInfo(symbol, exchange, allowNonPositivePrice)
      this._pendingTickers.set(symbol, pendingTickerInfo)
    }

    return pendingTickerInfo
  }

  public hasPendingTickerInfo(symbol: string) {
    return this._pendingTickers.has(symbol)
  }
}

class PendingDerivativeTickerInfo {
  private _lastPrice?: number
  private _openInterest?: number
  private _fundingRate?: number
  private _fundingTimestamp?: Date
  private _predictedFundingRate?: number
  private _indexPrice?: number
  private _markPrice?: number
  private _timestamp?: Date
  private _hasChanged = false
  private readonly _asPrice: typeof asNumberOrUndefined

  constructor(
    private readonly _symbol: string,
    private readonly _exchange: Exchange,
    allowNonPositivePrice: boolean
  ) {
    this._asPrice = allowNonPositivePrice ? asNumberOrUndefined : asPositiveNumberOrUndefined
  }

  public getCurrentFundingTimestamp() {
    return this._fundingTimestamp
  }

  // A valid repeat is accepted for timestamp handling but does not mark the ticker as changed.
  public updateOpenInterest(value: NumericInput, options?: NumericOptions) {
    const parsed = asNonNegativeNumberOrUndefined(value, options)
    this._openInterest = this._updateNumber(this._openInterest, parsed)
    return parsed !== undefined
  }

  public updateMarkPrice(value: NumericInput, options?: NumericOptions) {
    const parsed = this._asPrice(value, options)
    this._markPrice = this._updateNumber(this._markPrice, parsed)
    return parsed !== undefined
  }

  public updateFundingRate(value: NumericInput, options?: NumericOptions) {
    const parsed = asNumberOrUndefined(value, options)
    this._fundingRate = this._updateNumber(this._fundingRate, parsed)
    return parsed !== undefined
  }

  public updatePredictedFundingRate(value: NumericInput, options?: NumericOptions) {
    const parsed = asNumberOrUndefined(value, options)
    this._predictedFundingRate = this._updateNumber(this._predictedFundingRate, parsed)
    return parsed !== undefined
  }

  public updateFundingTimestamp(fundingTimestamp: Date | undefined | null) {
    if (fundingTimestamp === undefined || fundingTimestamp === null) {
      return false
    }

    const time = fundingTimestamp.valueOf()
    const valid = time > 0
    if (valid && this._fundingTimestamp?.valueOf() !== time) {
      this._fundingTimestamp = fundingTimestamp
      this._hasChanged = true
    }
    return valid
  }

  public updateIndexPrice(value: NumericInput, options?: NumericOptions) {
    const parsed = asPositiveNumberOrUndefined(value, options)
    this._indexPrice = this._updateNumber(this._indexPrice, parsed)
    return parsed !== undefined
  }

  public updateLastPrice(value: NumericInput, options?: NumericOptions) {
    const parsed = this._asPrice(value, options)
    this._lastPrice = this._updateNumber(this._lastPrice, parsed)
    return parsed !== undefined
  }

  private _updateNumber(previous: number | undefined, value: number | undefined) {
    if (value === undefined || value === previous) {
      return previous
    }
    this._hasChanged = true
    return value
  }

  public updateTimestamp(timestamp: Date) {
    const time = timestamp.valueOf()
    if (time > 0 && (this._timestamp === undefined || this._timestamp.valueOf() <= time)) {
      this._timestamp = timestamp
    }
  }

  public hasChanged() {
    return this._hasChanged
  }

  public getSnapshot(localTimestamp: Date): DerivativeTicker {
    this._hasChanged = false
    this._timestamp ??= localTimestamp

    return {
      type: 'derivative_ticker',
      symbol: this._symbol,
      exchange: this._exchange,
      lastPrice: this._lastPrice,
      openInterest: this._openInterest,
      fundingRate: this._fundingRate,
      fundingTimestamp: this._fundingTimestamp,
      predictedFundingRate: this._predictedFundingRate,
      indexPrice: this._indexPrice,
      markPrice: this._markPrice,
      timestamp: this._timestamp,
      localTimestamp
    }
  }
}
