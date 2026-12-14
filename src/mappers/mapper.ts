import {
  asNonNegativeNumberOrUndefined,
  asNumberOrUndefined,
  asPositiveNumberOrUndefined,
  type NumericInput,
  type NumericOptions
} from '../handy.ts'
import { DerivativeTicker, Exchange, FilterForExchange, NormalizedData } from '../types.ts'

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

type Writeable<T> = { -readonly [P in keyof T]: T[P] }

export class PendingTickerInfoHelper {
  private readonly _pendingTickers: Map<string, PendingDerivativeTickerInfo> = new Map()

  public getPendingTickerInfo(symbol: string, exchange: Exchange, options?: { allowNonPositivePrice?: boolean }) {
    let pendingTickerInfo = this._pendingTickers.get(symbol)
    if (pendingTickerInfo === undefined) {
      pendingTickerInfo = new PendingDerivativeTickerInfo(symbol, exchange, options?.allowNonPositivePrice === true)
      this._pendingTickers.set(symbol, pendingTickerInfo)
    }

    return pendingTickerInfo
  }
  public hasPendingTickerInfo(symbol: string) {
    return this._pendingTickers.has(symbol)
  }
}

class PendingDerivativeTickerInfo {
  private _pendingTicker: Writeable<DerivativeTicker>
  private _hasChanged: boolean
  private readonly _asPrice: typeof asNumberOrUndefined

  constructor(symbol: string, exchange: Exchange, allowNonPositivePrice: boolean) {
    this._asPrice = allowNonPositivePrice ? asNumberOrUndefined : asPositiveNumberOrUndefined
    this._pendingTicker = {
      type: 'derivative_ticker',
      symbol,
      exchange,
      lastPrice: undefined,
      openInterest: undefined,
      fundingRate: undefined,
      fundingTimestamp: undefined,
      predictedFundingRate: undefined,
      indexPrice: undefined,
      markPrice: undefined,
      timestamp: undefined as any,
      localTimestamp: new Date()
    }

    this._hasChanged = false
  }

  public getCurrentFundingTimestamp() {
    return this._pendingTicker.fundingTimestamp
  }

  // Numeric setters report whether the input was valid, even if unchanged. Only changes trigger a snapshot.
  public updateOpenInterest(value: NumericInput, options?: NumericOptions) {
    return this._updateNumber('openInterest', asNonNegativeNumberOrUndefined(value, options))
  }

  public updateMarkPrice(value: NumericInput, options?: NumericOptions) {
    return this._updateNumber('markPrice', this._asPrice(value, options))
  }

  public updateFundingRate(value: NumericInput, options?: NumericOptions) {
    return this._updateNumber('fundingRate', asNumberOrUndefined(value, options))
  }

  public updatePredictedFundingRate(value: NumericInput, options?: NumericOptions) {
    return this._updateNumber('predictedFundingRate', asNumberOrUndefined(value, options))
  }

  public clearPredictedFundingRate() {
    if (this._pendingTicker.predictedFundingRate !== undefined) {
      this._pendingTicker.predictedFundingRate = undefined
      this._hasChanged = true
    }
  }

  public updateFundingTimestamp(fundingTimestamp: Date | undefined | null) {
    if (fundingTimestamp === undefined || fundingTimestamp === null) {
      return
    }

    if (
      this._pendingTicker.fundingTimestamp === undefined ||
      this._pendingTicker.fundingTimestamp.valueOf() !== fundingTimestamp.valueOf()
    ) {
      this._pendingTicker.fundingTimestamp = fundingTimestamp
      this._hasChanged = true
    }
  }

  public updateIndexPrice(value: NumericInput, options?: NumericOptions) {
    return this._updateNumber('indexPrice', asPositiveNumberOrUndefined(value, options))
  }

  public updateLastPrice(value: NumericInput, options?: NumericOptions) {
    return this._updateNumber('lastPrice', this._asPrice(value, options))
  }

  private _updateNumber(
    field: 'openInterest' | 'markPrice' | 'fundingRate' | 'predictedFundingRate' | 'indexPrice' | 'lastPrice',
    value: number | undefined
  ) {
    if (value === undefined) {
      return false
    }
    if (this._pendingTicker[field] !== value) {
      this._pendingTicker[field] = value
      this._hasChanged = true
    }
    return true
  }

  public updateTimestamp(timestamp: Date) {
    if (this._pendingTicker.timestamp === undefined || this._pendingTicker.timestamp.valueOf() <= timestamp.valueOf()) {
      this._pendingTicker.timestamp = timestamp
    }
  }

  public hasChanged() {
    return this._hasChanged
  }

  public getSnapshot(localTimestamp: Date): DerivativeTicker {
    this._hasChanged = false
    this._pendingTicker.localTimestamp = localTimestamp

    if (this._pendingTicker.timestamp === undefined) {
      this._pendingTicker.timestamp = localTimestamp
    }

    return { ...this._pendingTicker }
  }
}
