import { asQuoteSideOrUndefined, fromMicroSecondsToDate, upperCaseSymbols } from '../handy.ts'
import { BookChange, BookTicker, DerivativeTicker, Trade } from '../types.ts'
import {
  DeltaIndiaBookChangeMapper,
  DeltaIndiaBookTickerMapper,
  DeltaIndiaDerivativeTickerMapper,
  DeltaIndiaTradesMapper
} from './delta_india.ts'
import { Mapper, PendingTickerInfoHelper } from './mapper.ts'
import { exchangeMappers, mapper } from './registry.ts'

const DELTA_V2_API_SWITCH_DATE = new Date('2020-10-14T00:00:00.000Z')
const DELTA_BOOK_CHANGE_SWITCH_DATE = new Date('2023-04-01T00:00:00.000Z')
// Since 2025-10-22 08:18:12 UTC predicted_funding_rate repeats funding_rate, the running rate for the current period.
// Replay switches mappers on whole minutes, so the switch starts at 08:18.
const DELTA_CURRENT_PERIOD_FUNDING_DATE = new Date('2025-10-22T08:18:00.000Z')
// Delta stopped serving l1_orderbook and l2_updates. Data recorded after this date comes from the API that Delta India uses.
const DELTA_NEW_API_SWITCH_DATE = new Date('2026-12-22T09:28:00.000Z')

export const deltaMappers = exchangeMappers({
  delta: {
    trades: mapper([
      { until: DELTA_V2_API_SWITCH_DATE, use: () => new DeltaTradesMapper({ channel: 'recent_trade' }) },
      { until: DELTA_NEW_API_SWITCH_DATE, use: () => new DeltaTradesMapper({ channel: 'all_trades' }) },
      { use: () => new DeltaIndiaTradesMapper('delta') }
    ]),
    bookChanges: mapper([
      { until: DELTA_BOOK_CHANGE_SWITCH_DATE, use: () => new DeltaBookChangeMapper({ channel: 'l2_orderbook' }) },
      { until: DELTA_NEW_API_SWITCH_DATE, use: () => new DeltaBookChangeMapper({ channel: 'l2_updates' }) },
      { use: () => new DeltaIndiaBookChangeMapper('delta') }
    ]),
    derivativeTickers: mapper([
      {
        until: DELTA_V2_API_SWITCH_DATE,
        use: () => new DeltaDerivativeTickerMapper({ tradeChannel: 'recent_trade', hasPredictedFundingRate: true })
      },
      {
        until: DELTA_CURRENT_PERIOD_FUNDING_DATE,
        use: () => new DeltaDerivativeTickerMapper({ tradeChannel: 'all_trades', hasPredictedFundingRate: true })
      },
      {
        until: DELTA_NEW_API_SWITCH_DATE,
        use: () => new DeltaDerivativeTickerMapper({ tradeChannel: 'all_trades', hasPredictedFundingRate: false })
      },
      { use: () => new DeltaIndiaDerivativeTickerMapper('delta', (symbol) => !isSpot(symbol)) }
    ]),
    bookTickers: mapper([
      { until: DELTA_NEW_API_SWITCH_DATE, use: () => new DeltaBookTickerMapper() },
      { use: () => new DeltaIndiaBookTickerMapper('delta') }
    ])
  }
})

class DeltaTradesMapper implements Mapper<'delta', Trade> {
  constructor(private readonly options: { channel: DeltaTrade['type'] }) {}

  canHandle(message: DeltaTrade) {
    return message.type === this.options.channel
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: this.options.channel, symbols: upperCaseSymbols(symbols) }]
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
  constructor(private readonly options: { channel: (DeltaL2OrderBook | DeltaL2UpdateMessage)['type'] }) {}

  canHandle(message: DeltaL2OrderBook | DeltaL2UpdateMessage) {
    return message.type === this.options.channel
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: this.options.channel, symbols: upperCaseSymbols(symbols) }]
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
  constructor(private readonly options: { tradeChannel: DeltaTrade['type']; hasPredictedFundingRate: boolean }) {}

  private readonly pendingTickerInfoHelper = new PendingTickerInfoHelper({
    allowNonPositivePrice: allowsNonPositivePrice
  })

  canHandle(message: DeltaTrade | DeltaMarkPrice | DeltaFundingRate) {
    return message.type === this.options.tradeChannel || message.type === 'funding_rate' || message.type === 'mark_price'
  }

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)
    return [
      { channel: this.options.tradeChannel, symbols },
      { channel: 'funding_rate', symbols } as const,
      { channel: 'mark_price', symbols: symbols.map((symbol) => `MARK:${symbol}`) } as const
    ]
  }

  *map(message: DeltaTrade | DeltaMarkPrice | DeltaFundingRate, localTimestamp: Date): IterableIterator<DerivativeTicker> {
    const symbol = message.symbol.replace(/^MARK:/, '')
    if (isSpot(symbol)) {
      return
    }
    const pendingTickerInfo = this.pendingTickerInfoHelper.getPendingTickerInfo(symbol, 'delta')

    if (message.type === 'recent_trade' || message.type === 'all_trades') {
      pendingTickerInfo.updateLastPrice(message.price)
    }
    if (message.type === 'mark_price') {
      pendingTickerInfo.updateMarkPrice(message.price)
    }

    if (message.type === 'funding_rate') {
      // Delta publishes funding rates in percentage points; normalized rates are fractions.
      pendingTickerInfo.updateFundingRate(message.funding_rate, { scale: 100 })
      if (this.options.hasPredictedFundingRate) {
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

// Spot pairs (BTC_USDT) trade on the same feed; Delta derivative symbols have longer names before "_" (BTCUSD_27Dec, BSVUSD_USDT).
// Same rule as Tardis API instrument types.
function isSpot(symbol: string) {
  return symbol.includes('_') && symbol.split('_')[0].length <= 5
}

// Option combinations and interest rate swaps can have signed prices.
function allowsNonPositivePrice(symbol: string) {
  return /^(CS|PS|IRS)-/.test(symbol)
}

class DeltaBookTickerMapper implements Mapper<'delta', BookTicker> {
  canHandle(message: DeltaL1Message) {
    return message.type === 'l1_orderbook'
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: 'l1_orderbook', symbols: upperCaseSymbols(symbols) } as const]
  }

  *map(message: DeltaL1Message, localTimestamp: Date) {
    const options = { allowNonPositivePrice: allowsNonPositivePrice(message.symbol) }
    const ask = asQuoteSideOrUndefined(message.best_ask, message.ask_qty, options)
    const bid = asQuoteSideOrUndefined(message.best_bid, message.bid_qty, options)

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
