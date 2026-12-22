import {
  asNonNegativeNumberOrUndefined,
  asNumberOrUndefined,
  asPositiveNumberOrUndefined,
  asQuoteSideOrUndefined,
  fromMicroSecondsToDate,
  resetSymbolState,
  upperCaseSymbols
} from '../handy.ts'
import type { BookChange, BookTicker, DerivativeTicker, OptionSummary, Trade } from '../types.ts'
import { type Mapper, PendingTickerInfoHelper } from './mapper.ts'
import { exchangeMappers } from './registry.ts'

export const deltaIndiaMappers = exchangeMappers({
  'delta-india': {
    trades: () => new DeltaIndiaTradesMapper('delta-india'),
    bookChanges: () => new DeltaIndiaBookChangeMapper('delta-india'),
    bookTickers: () => new DeltaIndiaBookTickerMapper('delta-india'),
    derivativeTickers: () => new DeltaIndiaDerivativeTickerMapper('delta-india', isDerivative),
    optionsSummary: () => new DeltaIndiaOptionSummaryMapper()
  }
})

// Delta Global uses these mappers since it moved to the same API.
type DeltaExchange = 'delta' | 'delta-india'

export class DeltaIndiaTradesMapper implements Mapper<DeltaExchange, Trade> {
  constructor(private readonly exchange: DeltaExchange) {}

  canHandle(message: DeltaIndiaTrade) {
    return message.type === 'trades'
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: 'trades', symbols: upperCaseSymbols(symbols) } as const]
  }

  *map(message: DeltaIndiaTrade, localTimestamp: Date): IterableIterator<Trade> {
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

export class DeltaIndiaBookChangeMapper implements Mapper<DeltaExchange, BookChange> {
  constructor(private readonly exchange: DeltaExchange) {}

  private readonly initialized = new Set<string>()

  reset(symbols: readonly string[] | undefined) {
    resetSymbolState(this.initialized, symbols)
  }

  canHandle(message: DeltaIndiaDepth) {
    return message.type === 'ob_updates' && (message.action === 'snapshot' || message.action === 'update')
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: 'ob_updates', symbols: upperCaseSymbols(symbols) } as const]
  }

  *map(message: DeltaIndiaDepth, localTimestamp: Date): IterableIterator<BookChange> {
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

  private mapLevel([price, amount]: DeltaIndiaBookLevel) {
    return { price: Number(price), amount: Number(amount) }
  }
}

export class DeltaIndiaBookTickerMapper implements Mapper<DeltaExchange, BookTicker> {
  constructor(private readonly exchange: DeltaExchange) {}

  canHandle(message: DeltaIndiaBBO) {
    return message.type === 'ob_l1'
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: 'ob_l1', symbols: upperCaseSymbols(symbols) } as const]
  }

  *map(message: DeltaIndiaBBO, localTimestamp: Date): IterableIterator<BookTicker> {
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

export class DeltaIndiaDerivativeTickerMapper implements Mapper<DeltaExchange, DerivativeTicker> {
  constructor(
    private readonly exchange: DeltaExchange,
    private readonly isDerivative: (symbol: string) => boolean
  ) {}

  private readonly pending = new PendingTickerInfoHelper()

  canHandle(message: DeltaIndiaTicker | DeltaIndiaPrice | DeltaIndiaFunding) {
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

  *map(message: DeltaIndiaTicker | DeltaIndiaPrice | DeltaIndiaFunding, localTimestamp: Date): IterableIterator<DerivativeTicker> {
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
  canHandle(message: DeltaIndiaTicker) {
    return message.type === 'ticker'
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: 'ticker', symbols: upperCaseSymbols(symbols) } as const]
  }

  *map(message: DeltaIndiaTicker, localTimestamp: Date): IterableIterator<OptionSummary> {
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

function isDerivative(symbol: string) {
  return !isOption(symbol) && !symbol.endsWith('_INR')
}
function isOption(symbol: string) {
  return symbol.startsWith('C-') || symbol.startsWith('P-')
}

type DeltaIndiaChannel =
  'trades' | 'ob_updates' | 'ob_l1' | 'ticker' | 'mark_price' | 'funding_rate' | 'spot_price' | 'product_updates' | 'system_status'

type DeltaIndiaMessage<Channel extends DeltaIndiaChannel> = {
  type: Channel
  sy: string
  ts: number
}

type DeltaIndiaTrade = DeltaIndiaMessage<'trades'> & {
  p: string
  s: number
  r: 't' | 'm'
  t: number
}

type DeltaIndiaDepth = DeltaIndiaMessage<'ob_updates'> & {
  action: 'snapshot' | 'update'
  a: DeltaIndiaBookLevel[]
  b: DeltaIndiaBookLevel[]
  seq: number
  cs: number
}
type DeltaIndiaBookLevel = [price: string, size: string]

type DeltaIndiaBBO = DeltaIndiaMessage<'ob_l1'> & {
  ap: string | null
  as: string | null
  bp: string | null
  bs: string | null
  lts: number
}

type DeltaIndiaPrice = DeltaIndiaMessage<'mark_price'> & {
  p: string
}

type DeltaIndiaFunding = DeltaIndiaMessage<'funding_rate'> & {
  fr: number
  fi: number
  nfr: number
}

type DeltaIndiaTicker = DeltaIndiaMessage<'ticker'> & {
  sp: string | null
  d: DeltaIndiaTickerContract[]
}

type DeltaIndiaTickerContract = {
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
