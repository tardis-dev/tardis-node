import { fromMicroSecondsToDate, upperCaseSymbols } from '../handy.ts'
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
    const pendingTickerInfo = this.pendingTickerInfoHelper.getPendingTickerInfo(symbol, 'delta', {
      // Option combinations and interest rate swaps can have signed prices.
      allowNonPositivePrice: /^(CS|PS|IRS)-/.test(symbol)
    })

    if (message.type === 'recent_trade' || message.type === 'all_trades') {
      pendingTickerInfo.updateLastPrice(message.price)
    }
    if (message.type === 'mark_price') {
      pendingTickerInfo.updateMarkPrice(message.price)
    }

    if (message.type === 'funding_rate') {
      // Delta publishes both rates in percentage points.
      pendingTickerInfo.updateFundingRate(message.funding_rate, { scale: 100 })
      // At settlement Delta sends null until it has an estimate for the new period.
      if (message.predicted_funding_rate === null) {
        pendingTickerInfo.clearPredictedFundingRate()
      } else {
        pendingTickerInfo.updatePredictedFundingRate(message.predicted_funding_rate, { scale: 100 })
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
    const ticker: BookTicker = {
      type: 'book_ticker',
      symbol: message.symbol,
      exchange: 'delta',
      askAmount: message.ask_qty !== undefined ? Number(message.ask_qty) : undefined,
      askPrice: message.best_ask !== undefined ? Number(message.best_ask) : undefined,
      bidPrice: message.best_bid !== undefined ? Number(message.best_bid) : undefined,
      bidAmount: message.bid_qty !== undefined ? Number(message.bid_qty) : undefined,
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
  predicted_funding_rate?: number | null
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
