import {
  asNonNegativeNumberOrUndefined,
  asNumberOrUndefined,
  asPositiveNumberOrUndefined,
  type NumericInput,
  type NumericOptions,
  resetSymbolState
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

  /**
   * Forgets state for the given exchange-native symbols, compared ignoring case; `undefined` means every symbol.
   * Implement it only when remembered state would misread a restarted stream. Without it, a partial disconnect keeps
   * the mapper in replay and creates a new one in real time.
   */
  reset?: (symbols: readonly string[] | undefined) => void
}

export type MapperFactory<T extends Exchange, U extends NormalizedData> = ((exchange: T, localTimestamp: Date) => Mapper<T, U>) & {
  getLatest?: (exchange: T) => Mapper<T, U>
  getSwitchDates?: (exchange: T) => readonly Date[]
  dataType?: U['type']
}

/** Every derivative ticker mapper extends this class. It keeps the last values of each ticker, which is returned only when one of them changes. */
export abstract class DerivativeTickerMapper {
  private readonly _tickers = new Map<string, PendingDerivativeTickerInfo>()

  constructor(private readonly _allowsNonPositivePrice: (symbol: string) => boolean = () => false) {}

  reset(symbols: readonly string[] | undefined) {
    resetSymbolState(this._tickers, symbols)
  }

  protected getTicker(symbol: string, exchange: Exchange) {
    let ticker = this._tickers.get(symbol)
    if (ticker === undefined) {
      ticker = new PendingDerivativeTickerInfo(symbol, exchange, this._allowsNonPositivePrice(symbol))
      this._tickers.set(symbol, ticker)
    }
    return ticker
  }

  protected hasTicker(symbol: string) {
    return this._tickers.has(symbol)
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
