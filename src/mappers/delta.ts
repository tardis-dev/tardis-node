import {
  asNonNegativeNumberOrUndefined,
  asNumberOrUndefined,
  asPositiveNumberOrUndefined,
  asQuoteSideOrUndefined,
  fromMicroSecondsToDate,
  resetSymbolState,
  upperCaseSymbols
} from '../handy.ts'
import { BookChange, BookTicker, DerivativeTicker, OptionSummary, Trade } from '../types.ts'
import { Mapper, PendingTickerInfoHelper } from './mapper.ts'
import { exchangeMappers, mapper } from './registry.ts'

const DELTA_V2_API_SWITCH_DATE = new Date('2020-10-14T00:00:00.000Z')
const DELTA_BOOK_CHANGE_SWITCH_DATE = new Date('2023-04-01T00:00:00.000Z')
// Since 2025-10-22 08:18:12 UTC predicted_funding_rate repeats funding_rate, the running rate for the current period.
// Replay switches mappers on whole minutes, so the switch starts at 08:18.
const DELTA_CURRENT_PERIOD_FUNDING_DATE = new Date('2025-10-22T08:18:00.000Z')
const DELTA_NEW_API_SWITCH_DATE = new Date('2026-12-22T10:58:00.000Z')

export const deltaMappers = exchangeMappers({
  delta: {
    trades: mapper([
      { until: DELTA_V2_API_SWITCH_DATE, use: () => new DeltaLegacyTradesMapper({ channel: 'recent_trade' }) },
      { until: DELTA_NEW_API_SWITCH_DATE, use: () => new DeltaLegacyTradesMapper({ channel: 'all_trades' }) },
      { use: () => new DeltaTradesMapper('delta') }
    ]),
    bookChanges: mapper([
      { until: DELTA_BOOK_CHANGE_SWITCH_DATE, use: () => new DeltaLegacyBookChangeMapper({ channel: 'l2_orderbook' }) },
      { until: DELTA_NEW_API_SWITCH_DATE, use: () => new DeltaLegacyBookChangeMapper({ channel: 'l2_updates' }) },
      { use: () => new DeltaBookChangeMapper('delta') }
    ]),
    derivativeTickers: mapper([
      {
        until: DELTA_V2_API_SWITCH_DATE,
        use: () => new DeltaLegacyDerivativeTickerMapper({ tradeChannel: 'recent_trade', hasPredictedFundingRate: true })
      },
      {
        until: DELTA_CURRENT_PERIOD_FUNDING_DATE,
        use: () => new DeltaLegacyDerivativeTickerMapper({ tradeChannel: 'all_trades', hasPredictedFundingRate: true })
      },
      {
        until: DELTA_NEW_API_SWITCH_DATE,
        use: () => new DeltaLegacyDerivativeTickerMapper({ tradeChannel: 'all_trades', hasPredictedFundingRate: false })
      },
      { use: () => new DeltaDerivativeTickerMapper('delta', isGlobalDerivative) }
    ]),
    bookTickers: mapper([
      { until: DELTA_NEW_API_SWITCH_DATE, use: () => new DeltaLegacyBookTickerMapper() },
      { use: () => new DeltaBookTickerMapper('delta') }
    ])
  },
  'delta-india': {
    trades: () => new DeltaTradesMapper('delta-india'),
    bookChanges: () => new DeltaBookChangeMapper('delta-india'),
    bookTickers: () => new DeltaBookTickerMapper('delta-india'),
    derivativeTickers: () => new DeltaDerivativeTickerMapper('delta-india', isIndiaDerivative),
    optionsSummary: () => new DeltaIndiaOptionSummaryMapper()
  }
})

type DeltaExchange = 'delta' | 'delta-india'

class DeltaTradesMapper implements Mapper<DeltaExchange, Trade> {
  constructor(private readonly exchange: DeltaExchange) {}

  canHandle(message: DeltaTrade) {
    return message.type === 'trades'
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: 'trades', symbols: upperCaseSymbols(symbols) } as const]
  }

  *map(message: DeltaTrade, localTimestamp: Date): IterableIterator<Trade> {
    yield {
      type: 'trade',
      exchange: this.exchange,
      symbol: message.sy,
      id: undefined,
      price: Number(message.p),
      amount: Number(message.s),
      side: message.r === 't' ? 'buy' : 'sell',
      timestamp: fromMicroSecondsToDate(message.t),
      localTimestamp
    }
  }
}

class DeltaBookChangeMapper implements Mapper<DeltaExchange, BookChange> {
  constructor(private readonly exchange: DeltaExchange) {}

  private readonly initialized = new Set<string>()

  reset(symbols: readonly string[] | undefined) {
    resetSymbolState(this.initialized, symbols)
  }

  canHandle(message: DeltaDepth) {
    return message.type === 'ob_updates' && (message.action === 'snapshot' || message.action === 'update')
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: 'ob_updates', symbols: upperCaseSymbols(symbols) } as const]
  }

  *map(message: DeltaDepth, localTimestamp: Date): IterableIterator<BookChange> {
    if (message.action === 'snapshot') {
      this.initialized.add(message.sy)
    }

    if (!this.initialized.has(message.sy)) {
      return
    }

    yield {
      type: 'book_change',
      exchange: this.exchange,
      symbol: message.sy,
      isSnapshot: message.action === 'snapshot',
      bids: message.b.map(this.mapLevel),
      asks: message.a.map(this.mapLevel),
      timestamp: fromMicroSecondsToDate(message.ts),
      localTimestamp
    }
  }

  private mapLevel([price, amount]: DeltaBookLevel) {
    return { price: Number(price), amount: Number(amount) }
  }
}

class DeltaBookTickerMapper implements Mapper<DeltaExchange, BookTicker> {
  constructor(private readonly exchange: DeltaExchange) {}

  canHandle(message: DeltaBBO) {
    return message.type === 'ob_l1'
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: 'ob_l1', symbols: upperCaseSymbols(symbols) } as const]
  }

  *map(message: DeltaBBO, localTimestamp: Date): IterableIterator<BookTicker> {
    const ask = asQuoteSideOrUndefined(message.ap, message.as)
    const bid = asQuoteSideOrUndefined(message.bp, message.bs)

    yield {
      type: 'book_ticker',
      exchange: this.exchange,
      symbol: message.sy,
      askPrice: ask?.price,
      askAmount: ask?.amount,
      bidPrice: bid?.price,
      bidAmount: bid?.amount,
      timestamp: fromMicroSecondsToDate(message.lts),
      localTimestamp
    }
  }
}

class DeltaDerivativeTickerMapper implements Mapper<DeltaExchange, DerivativeTicker> {
  constructor(
    private readonly exchange: DeltaExchange,
    private readonly isDerivative: (symbol: string) => boolean
  ) {}

  private readonly pending = new PendingTickerInfoHelper()

  reset(symbols: readonly string[] | undefined) {
    this.pending.reset(symbols)
  }

  canHandle(message: DeltaTicker | DeltaPrice | DeltaFunding) {
    return message.type === 'ticker' || message.type === 'mark_price' || message.type === 'funding_rate'
  }

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)
    return [
      { channel: 'ticker', symbols } as const,
      { channel: 'mark_price', symbols: symbols.map((symbol) => `MARK:${symbol}`) } as const,
      { channel: 'funding_rate', symbols } as const
    ]
  }

  *map(message: DeltaTicker | DeltaPrice | DeltaFunding, localTimestamp: Date): IterableIterator<DerivativeTicker> {
    const timestamp = fromMicroSecondsToDate(message.ts)

    if (message.type === 'ticker') {
      for (const ticker of message.d) {
        if (!this.isDerivative(ticker.s)) {
          continue
        }

        const pending = this.pending.getPendingTickerInfo(ticker.s, this.exchange)
        pending.updateLastPrice(ticker.ohlc[3])
        pending.updateOpenInterest(ticker.oi[0])
        pending.updateIndexPrice(message.sp)
        pending.updateTimestamp(timestamp)

        if (pending.hasChanged()) {
          yield pending.getSnapshot(localTimestamp)
        }
      }
      return
    }

    const symbol = message.sy.replace(/^MARK:/, '')
    if (!this.isDerivative(symbol)) {
      return
    }

    const pending = this.pending.getPendingTickerInfo(symbol, this.exchange)
    if (message.type === 'mark_price') {
      pending.updateMarkPrice(message.p)
    }
    if (message.type === 'funding_rate') {
      // Delta publishes funding rates in percentage points; normalized rates are fractions.
      pending.updateFundingRate(message.fr, { scale: 100 })
      pending.updateFundingTimestamp(fromMicroSecondsToDate(message.nfr))
    }
    pending.updateTimestamp(timestamp)

    if (pending.hasChanged()) {
      yield pending.getSnapshot(localTimestamp)
    }
  }
}

class DeltaIndiaOptionSummaryMapper implements Mapper<'delta-india', OptionSummary> {
  canHandle(message: DeltaTicker) {
    return message.type === 'ticker'
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: 'ticker', symbols: upperCaseSymbols(symbols) } as const]
  }

  *map(message: DeltaTicker, localTimestamp: Date): IterableIterator<OptionSummary> {
    for (const ticker of message.d) {
      if (!isOption(ticker.s)) {
        continue
      }
      const [side, asset, strike, expiry] = ticker.s.split('-')
      const ask = asQuoteSideOrUndefined(ticker.q[0], ticker.q[1])
      const bid = asQuoteSideOrUndefined(ticker.q[2], ticker.q[3])

      yield {
        type: 'option_summary',
        exchange: 'delta-india',
        symbol: ticker.s,
        optionType: side === 'C' ? 'call' : 'put',
        strikePrice: Number(strike),
        expirationDate: this.parseExpirationDate(expiry, asset === 'XAUT' ? 16 : 12),
        bestAskPrice: ask?.price,
        bestAskAmount: ask?.amount,
        bestBidPrice: bid?.price,
        bestBidAmount: bid?.amount,
        bestAskIV: ask !== undefined ? asPositiveNumberOrUndefined(ticker.qiv[0]) : undefined,
        bestBidIV: bid !== undefined ? asPositiveNumberOrUndefined(ticker.qiv[1]) : undefined,
        markIV: asPositiveNumberOrUndefined(ticker.qiv[2]),
        lastPrice: asPositiveNumberOrUndefined(ticker.ohlc[3]),
        openInterest: asNonNegativeNumberOrUndefined(ticker.oi[0]),
        markPrice: asNonNegativeNumberOrUndefined(ticker.m),
        delta: asNumberOrUndefined(ticker.g[0]),
        gamma: asNumberOrUndefined(ticker.g[1]),
        rho: asNumberOrUndefined(ticker.g[2]),
        theta: asNumberOrUndefined(ticker.g[3]),
        vega: asNumberOrUndefined(ticker.g[4]),
        underlyingPrice: asPositiveNumberOrUndefined(message.sp),
        underlyingIndex: asset === 'BTC' ? '.DEXBTUSD' : `.DE${asset}USD`,
        timestamp: fromMicroSecondsToDate(message.ts),
        localTimestamp
      }
    }
  }

  /** DDMMYY encodes no time; the UTC expiry hour depends on the asset. */
  private parseExpirationDate(expiry: string, expiryHour: number) {
    const day = Number(expiry.slice(0, 2))
    const month = Number(expiry.slice(2, 4))
    const year = 2000 + Number(expiry.slice(4))
    return new Date(Date.UTC(year, month - 1, day, expiryHour))
  }
}

function isGlobalDerivative(symbol: string) {
  return !isSpot(symbol)
}

function isIndiaDerivative(symbol: string) {
  return !isOption(symbol) && !symbol.endsWith('_INR')
}

function isOption(symbol: string) {
  return symbol.startsWith('C-') || symbol.startsWith('P-')
}

type DeltaChannel =
  'trades' | 'ob_updates' | 'ob_l1' | 'ticker' | 'mark_price' | 'funding_rate' | 'spot_price' | 'product_updates' | 'system_status'

type DeltaMessage<Channel extends DeltaChannel> = {
  type: Channel
  sy: string
  ts: number
}

type DeltaTrade = DeltaMessage<'trades'> & {
  p: string
  s: number
  r: 't' | 'm'
  t: number
}

type DeltaDepth = DeltaMessage<'ob_updates'> & {
  action: 'snapshot' | 'update'
  a: DeltaBookLevel[]
  b: DeltaBookLevel[]
  seq: number
  cs: number
}
type DeltaBookLevel = [price: string, size: string]

type DeltaBBO = DeltaMessage<'ob_l1'> & {
  ap: string | null
  as: string | null
  bp: string | null
  bs: string | null
  lts: number
}

type DeltaPrice = DeltaMessage<'mark_price'> & {
  p: string
}

type DeltaFunding = DeltaMessage<'funding_rate'> & {
  fr: number
  fi: number
  nfr: number
}

type DeltaTicker = DeltaMessage<'ticker'> & {
  sp: string | null
  d: DeltaTickerContract[]
}

type DeltaTickerContract = {
  i: number
  s: string
  m: string | null
  m24hc: string
  ohlc: [open: number | null, high: number | null, low: number | null, close: number | null]
  oi: [contracts: string | null, change: string | null]
  pb: [lower: string | null, upper: string | null]
  q: [askPrice: string | null, askSize: string | null, bidPrice: string | null, bidSize: string | null, impactMidPrice: string | null]
  qiv: [ask: string | null, bid: string | null, mark: string | null]
  g: [delta: string | null, gamma: string | null, rho: string | null, theta: string | null, vega: string | null]
  to: [turnover: number | null, turnoverUSD: number | null]
}

class DeltaLegacyTradesMapper implements Mapper<'delta', Trade> {
  constructor(private readonly options: { channel: DeltaLegacyTrade['type'] }) {}

  canHandle(message: DeltaLegacyTrade) {
    return message.type === this.options.channel
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: this.options.channel, symbols: upperCaseSymbols(symbols) }]
  }

  *map(message: DeltaLegacyTrade, localTimestamp: Date): IterableIterator<Trade> {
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

const mapBookLevel = (level: DeltaLegacyBookLevel) => {
  return {
    price: Number(level.limit_price),
    amount: Number(level.size)
  }
}

const mapL2Level = (level: DeltaLegacyL2Level) => {
  return {
    price: Number(level[0]),
    amount: Number(level[1])
  }
}

class DeltaLegacyBookChangeMapper implements Mapper<'delta', BookChange> {
  constructor(private readonly options: { channel: (DeltaLegacyL2OrderBook | DeltaLegacyL2UpdateMessage)['type'] }) {}

  canHandle(message: DeltaLegacyL2OrderBook | DeltaLegacyL2UpdateMessage) {
    return message.type === this.options.channel
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: this.options.channel, symbols: upperCaseSymbols(symbols) }]
  }

  *map(message: DeltaLegacyL2OrderBook | DeltaLegacyL2UpdateMessage, localTimestamp: Date): IterableIterator<BookChange> {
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

class DeltaLegacyDerivativeTickerMapper implements Mapper<'delta', DerivativeTicker> {
  constructor(private readonly options: { tradeChannel: DeltaLegacyTrade['type']; hasPredictedFundingRate: boolean }) {}

  private readonly pendingTickerInfoHelper = new PendingTickerInfoHelper({
    allowNonPositivePrice: allowsNonPositivePrice
  })

  canHandle(message: DeltaLegacyTrade | DeltaLegacyMarkPrice | DeltaLegacyFundingRate) {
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

  *map(
    message: DeltaLegacyTrade | DeltaLegacyMarkPrice | DeltaLegacyFundingRate,
    localTimestamp: Date
  ): IterableIterator<DerivativeTicker> {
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

class DeltaLegacyBookTickerMapper implements Mapper<'delta', BookTicker> {
  canHandle(message: DeltaLegacyL1Message) {
    return message.type === 'l1_orderbook'
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: 'l1_orderbook', symbols: upperCaseSymbols(symbols) } as const]
  }

  *map(message: DeltaLegacyL1Message, localTimestamp: Date) {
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

type DeltaLegacyTrade = {
  buyer_role: 'taker' | 'maker'
  price: string
  size: number | string
  symbol: string
  timestamp: number
  type: 'recent_trade' | 'all_trades'
}

type DeltaLegacyBookLevel = {
  limit_price: string
  size: number | string
}

type DeltaLegacyL2OrderBook = {
  buy: DeltaLegacyBookLevel[]
  sell: DeltaLegacyBookLevel[]
  symbol: string
  timestamp?: number
  type: 'l2_orderbook'
}

type DeltaLegacyMarkPrice = {
  price: string
  symbol: string
  timestamp: number
  type: 'mark_price'
}

type DeltaLegacyFundingRate = {
  funding_rate?: string | number
  next_funding_realization?: number
  predicted_funding_rate?: number
  symbol: string
  timestamp: number
  type: 'funding_rate'
}

type DeltaLegacyL2Level = [string, string]
type DeltaLegacyL2UpdateMessage =
  | {
      action: 'snapshot'
      asks: DeltaLegacyL2Level[]
      bids: DeltaLegacyL2Level[]
      cs: 220729409
      sequence_no: 3660223
      symbol: string
      timestamp: 1680307203021223
      type: 'l2_updates'
    }
  | {
      action: 'update'
      asks: DeltaLegacyL2Level[]
      bids: DeltaLegacyL2Level[]
      cs: 2728204214
      sequence_no: 3660224
      symbol: string
      timestamp: 1680307203771239
      type: 'l2_updates'
    }

type DeltaLegacyL1Message = {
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
