import {
  asNumberOrUndefined,
  asPositiveNumberOrUndefined,
  asQuoteSideOrUndefined,
  fromMicroSecondsToDate,
  upperCaseSymbols
} from '../handy.ts'
import { BookChange, BookTicker, DerivativeTicker, Trade } from '../types.ts'
import { Mapper, PendingTickerInfoHelper } from './mapper.ts'
import { exchangeMappers, mapper } from './registry.ts'

const DELTA_V2_API_SWITCH_DATE = new Date('2020-10-14T00:00:00.000Z')
const DELTA_BOOK_CHANGE_SWITCH_DATE = new Date('2023-04-01T00:00:00.000Z')

export const deltaMappers = exchangeMappers({
  delta: {
    trades: mapper([
      { until: DELTA_V2_API_SWITCH_DATE, use: () => new DeltaTradesMapper({ useV2Channels: false }) },
      { use: () => new DeltaTradesMapper({ useV2Channels: true }) }
    ]),
    bookChanges: mapper([
      { until: DELTA_BOOK_CHANGE_SWITCH_DATE, use: () => new DeltaBookChangeMapper({ useL2UpdatesChannel: false }) },
      { use: () => new DeltaBookChangeMapper({ useL2UpdatesChannel: true }) }
    ]),
    derivativeTickers: mapper([
      { until: DELTA_V2_API_SWITCH_DATE, use: () => new DeltaDerivativeTickerMapper({ useV2Channels: false }) },
      { use: () => new DeltaDerivativeTickerMapper({ useV2Channels: true }) }
    ]),
    bookTickers: () => new DeltaBookTickerMapper()
  }
})

class DeltaTradesMapper implements Mapper<'delta', Trade> {
  private readonly _useV2Channels: boolean

  constructor({ useV2Channels }: { useV2Channels: boolean }) {
    this._useV2Channels = useV2Channels
  }

  canHandle(message: DeltaTrade) {
    return message.type === (this._useV2Channels ? 'all_trades' : 'recent_trade')
  }

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)

    return [
      {
        channel: this._useV2Channels ? 'all_trades' : 'recent_trade',
        symbols
      } as const
    ]
  }

  *map(message: DeltaTrade, localTimestamp: Date): IterableIterator<Trade> {
    yield {
      type: 'trade',
      symbol: message.symbol,
      exchange: 'delta',
      id: undefined,
      price: Number(message.price),
      amount: Number(message.size),
      side: message.buyer_role === 'taker' ? 'buy' : 'sell',
      timestamp: fromMicroSecondsToDate(message.timestamp),
      localTimestamp: localTimestamp
    }
  }
}

const mapBookLevel = (level: DeltaBookLevel) => {
  return {
    price: Number(level.limit_price),
    amount: Number(level.size)
  }
}

const mapL2Level = (level: DeltaL2Level) => {
  return {
    price: Number(level[0]),
    amount: Number(level[1])
  }
}

class DeltaBookChangeMapper implements Mapper<'delta', BookChange> {
  private readonly _useL2UpdatesChannel: boolean

  constructor({ useL2UpdatesChannel }: { useL2UpdatesChannel: boolean }) {
    this._useL2UpdatesChannel = useL2UpdatesChannel
  }

  canHandle(message: DeltaL2OrderBook | DeltaL2UpdateMessage) {
    if (this._useL2UpdatesChannel) {
      return message.type === 'l2_updates'
    }
    return message.type === 'l2_orderbook'
  }

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)

    if (this._useL2UpdatesChannel) {
      return [
        {
          channel: 'l2_updates',
          symbols
        } as const
      ]
    }

    return [
      {
        channel: 'l2_orderbook',
        symbols
      } as const
    ]
  }

  *map(message: DeltaL2OrderBook | DeltaL2UpdateMessage, localTimestamp: Date): IterableIterator<BookChange> {
    if (message.type === 'l2_updates') {
      yield {
        type: 'book_change',
        symbol: message.symbol,
        exchange: 'delta',
        isSnapshot: message.action === 'snapshot',
        bids: message.bids !== undefined ? message.bids.map(mapL2Level) : [],
        asks: message.asks !== undefined ? message.asks.map(mapL2Level) : [],
        timestamp: message.timestamp !== undefined ? fromMicroSecondsToDate(message.timestamp) : localTimestamp,
        localTimestamp
      }
    } else {
      if (message.buy === undefined && message.sell === undefined) {
        return
      }
      yield {
        type: 'book_change',
        symbol: message.symbol,
        exchange: 'delta',
        isSnapshot: true,
        bids: message.buy !== undefined ? message.buy.map(mapBookLevel) : [],
        asks: message.sell !== undefined ? message.sell.map(mapBookLevel) : [],
        timestamp: message.timestamp !== undefined ? fromMicroSecondsToDate(message.timestamp) : localTimestamp,
        localTimestamp
      }
    }
  }
}

class DeltaDerivativeTickerMapper implements Mapper<'delta', DerivativeTicker> {
  private readonly _useV2Channels: boolean

  constructor({ useV2Channels }: { useV2Channels: boolean }) {
    this._useV2Channels = useV2Channels
  }

  private readonly pendingTickerInfoHelper = new PendingTickerInfoHelper()

  canHandle(message: DeltaTrade | DeltaMarkPrice | DeltaFundingRate) {
    return (
      message.type === (this._useV2Channels ? 'all_trades' : 'recent_trade') ||
      message.type === 'funding_rate' ||
      message.type === 'mark_price'
    )
  }

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)

    return [
      {
        channel: this._useV2Channels ? 'all_trades' : 'recent_trade',
        symbols
      } as const,
      {
        channel: 'funding_rate',
        symbols
      } as const,
      {
        channel: 'mark_price',
        symbols
      } as const
    ]
  }

  *map(message: DeltaTrade | DeltaMarkPrice | DeltaFundingRate, localTimestamp: Date): IterableIterator<DerivativeTicker> {
    const symbol = message.symbol.replace('MARK:', '')
    if (!isDerivative(symbol)) {
      return
    }
    const pendingTickerInfo = this.pendingTickerInfoHelper.getPendingTickerInfo(symbol, 'delta')
    const parsePrice = allowsNonPositivePrice(symbol) ? asNumberOrUndefined : asPositiveNumberOrUndefined

    if (message.type === 'recent_trade' || message.type === 'all_trades') {
      pendingTickerInfo.updateLastPrice(parsePrice(message.price))
    }
    if (message.type === 'mark_price') {
      pendingTickerInfo.updateMarkPrice(parsePrice(message.price))
    }

    if (message.type === 'funding_rate') {
      // Delta publishes funding rates in percentage points; normalized rates are fractions.
      const fundingRate = asNumberOrUndefined(message.funding_rate)
      if (fundingRate !== undefined) {
        pendingTickerInfo.updateFundingRate(fundingRate / 100)
      }

      const predictedFundingRate = asNumberOrUndefined(message.predicted_funding_rate)
      if (predictedFundingRate !== undefined) {
        pendingTickerInfo.updatePredictedFundingRate(predictedFundingRate / 100)
      }

      if (message.next_funding_realization !== undefined) {
        pendingTickerInfo.updateFundingTimestamp(fromMicroSecondsToDate(message.next_funding_realization))
      }
    }

    pendingTickerInfo.updateTimestamp(fromMicroSecondsToDate(message.timestamp))

    if (pendingTickerInfo.hasChanged()) {
      yield pendingTickerInfo.getSnapshot(localTimestamp)
    }
  }
}

const DELTA_SINGLE_OPTION_PREFIX = /^(?:C|P|B-C|B-P|TC|TP)-/
const DELTA_SPOT_SYMBOL = /^(?!.*USD_)[A-Z0-9]+_(?:USDT|USDC|BTC|INR)$/

function isDerivative(symbol: string) {
  return !DELTA_SINGLE_OPTION_PREFIX.test(symbol) && !DELTA_SPOT_SYMBOL.test(symbol)
}

function allowsNonPositivePrice(symbol: string) {
  // Spreads/combos (CS-/PS-) and interest rate swaps (IRS-) legitimately quote zero or negative prices.
  return symbol.startsWith('CS-') || symbol.startsWith('PS-') || symbol.startsWith('IRS-')
}

class DeltaBookTickerMapper implements Mapper<'delta', BookTicker> {
  canHandle(message: DeltaL1Message) {
    return message.type === 'l1_orderbook'
  }

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)

    return [
      {
        channel: 'l1_orderbook',
        symbols
      } as const
    ]
  }

  *map(message: DeltaL1Message, localTimestamp: Date) {
    const allowNonPositivePrice = allowsNonPositivePrice(message.symbol)
    const ask = asQuoteSideOrUndefined(message.best_ask, message.ask_qty, { allowNonPositivePrice })
    const bid = asQuoteSideOrUndefined(message.best_bid, message.bid_qty, { allowNonPositivePrice })

    const ticker: BookTicker = {
      type: 'book_ticker',
      symbol: message.symbol,
      exchange: 'delta',
      askAmount: ask?.amount,
      askPrice: ask?.price,
      bidPrice: bid?.price,
      bidAmount: bid?.amount,
      timestamp: message.timestamp !== undefined ? fromMicroSecondsToDate(message.timestamp) : localTimestamp,
      localTimestamp: localTimestamp
    }

    yield ticker
  }
}

type DeltaTrade = {
  buyer_role: 'taker' | 'maker'
  price: string
  size: number | string
  symbol: string
  timestamp: number
  type: 'recent_trade' | 'all_trades'
}

type DeltaBookLevel = {
  limit_price: string
  size: number | string
}

type DeltaL2OrderBook = {
  buy: DeltaBookLevel[]
  sell: DeltaBookLevel[]
  symbol: string
  timestamp?: number
  type: 'l2_orderbook'
}

type DeltaMarkPrice = {
  price: string
  symbol: string
  timestamp: number
  type: 'mark_price'
}

type DeltaFundingRate = {
  funding_rate?: string | number
  next_funding_realization?: number
  predicted_funding_rate?: number
  symbol: string
  timestamp: number
  type: 'funding_rate'
}

type DeltaL2Level = [string, string]
type DeltaL2UpdateMessage =
  | {
      action: 'snapshot'
      asks: DeltaL2Level[]
      bids: DeltaL2Level[]
      cs: 220729409
      sequence_no: 3660223
      symbol: string
      timestamp: 1680307203021223
      type: 'l2_updates'
    }
  | {
      action: 'update'
      asks: DeltaL2Level[]
      bids: DeltaL2Level[]
      cs: 2728204214
      sequence_no: 3660224
      symbol: string
      timestamp: 1680307203771239
      type: 'l2_updates'
    }

type DeltaL1Message = {
  ask_qty: '1950'
  best_ask: '4964.5'
  best_bid: '4802'
  bid_qty: '4356'
  last_sequence_no: 1680307203966299
  last_updated_at: 1680307203784000
  product_id: 103877
  symbol: 'P-BTC-33000-210423'
  timestamp: 1680307203966299
  type: 'l1_orderbook'
}
