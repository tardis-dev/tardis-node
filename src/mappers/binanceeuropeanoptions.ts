import {
  asNonNegativeNumberOrUndefined,
  asNumberOrUndefined,
  asPositiveNumberOrUndefined,
  asQuoteSideOrUndefined,
  lowerCaseSymbols,
  resetSymbolState,
  upperCaseSymbols
} from '../handy.ts'
import { BookChange, BookTicker, OptionSummary, Trade } from '../types.ts'
import { Mapper } from './mapper.ts'
import { exchangeMappers, mapper } from './registry.ts'

// Recordings change format at 15:07: the last legacy ticker arrives at 15:07:16, the first optionMarkPrice at 15:07:29.
const BINANCE_EUROPEAN_OPTIONS_V2_API_SWITCH_DATE = new Date('2025-12-17T15:07:00.000Z')

// https://binance-docs.github.io/apidocs/voptions/en/#websocket-market-streams

export const binanceEuropeanOptionsMappers = exchangeMappers({
  'binance-european-options': {
    trades: mapper([
      { until: BINANCE_EUROPEAN_OPTIONS_V2_API_SWITCH_DATE, use: () => new BinanceEuropeanOptionsTradesMapper() },
      { use: () => new BinanceEuropeanOptionsTradesMapperV2() }
    ]),
    bookChanges: mapper([
      {
        until: BINANCE_EUROPEAN_OPTIONS_V2_API_SWITCH_DATE,
        use: () => new BinanceEuropeanOptionsBookChangeMapper({ channel: 'depth100' })
      },
      { use: () => new BinanceEuropeanOptionsBookChangeMapper({ channel: 'depth20' }) }
    ]),
    optionsSummary: mapper([
      { until: BINANCE_EUROPEAN_OPTIONS_V2_API_SWITCH_DATE, use: () => new BinanceEuropeanOptionSummaryMapper() },
      { use: () => new BinanceEuropeanOptionSummaryMapperV2() }
    ]),
    bookTickers: () => new BinanceEuropeanOptionsBookTickerMapper()
  }
})

class BinanceEuropeanOptionsTradesMapper implements Mapper<'binance-european-options', Trade> {
  canHandle(message: BinanceResponse<any>) {
    if (message.stream === undefined) {
      return false
    }

    return message.stream.endsWith('@trade')
  }

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)

    return [{ channel: 'trade', symbols } as const]
  }

  *map(binanceTradeResponse: BinanceResponse<BinanceOptionsTradeData>, localTimestamp: Date) {
    const trade: Trade = {
      type: 'trade',
      symbol: binanceTradeResponse.data.s,
      exchange: 'binance-european-options',
      id: binanceTradeResponse.data.t,
      price: Number(binanceTradeResponse.data.p),
      amount: Number(binanceTradeResponse.data.q),
      side: binanceTradeResponse.data.S === '-1' ? 'sell' : 'buy',
      timestamp: new Date(binanceTradeResponse.data.T),
      localTimestamp: localTimestamp
    }

    yield trade
  }
}

class BinanceEuropeanOptionsTradesMapperV2 implements Mapper<'binance-european-options', Trade> {
  canHandle(message: BinanceResponse<any>) {
    if (message.stream === undefined) {
      return false
    }

    return message.stream.endsWith('@optionTrade')
  }

  getFilters(symbols: string[] = []) {
    symbols = lowerCaseSymbols(symbols)

    return [
      {
        channel: 'optionTrade',
        symbols
      } as const
    ]
  }

  *map(binanceTradeResponse: BinanceResponse<BinanceOptionsTradeDataV2>, localTimestamp: Date) {
    const trade: Trade = {
      type: 'trade',
      symbol: binanceTradeResponse.data.s,
      exchange: 'binance-european-options',
      id: String(binanceTradeResponse.data.t),
      price: Number(binanceTradeResponse.data.p),
      amount: Number(binanceTradeResponse.data.q),
      side: binanceTradeResponse.data.m ? 'sell' : 'buy',
      timestamp: new Date(binanceTradeResponse.data.T),
      localTimestamp: localTimestamp
    }

    yield trade
  }
}

class BinanceEuropeanOptionsBookChangeMapper implements Mapper<'binance-european-options', BookChange> {
  constructor(private readonly options: { channel: 'depth100' | 'depth20' }) {}

  canHandle(message: BinanceResponse<unknown>) {
    return message.stream !== undefined && message.stream.includes(`@${this.options.channel}`)
  }

  getFilters(symbols: string[] = []) {
    const { channel } = this.options
    return [{ channel, symbols: channel === 'depth100' ? upperCaseSymbols(symbols) : lowerCaseSymbols(symbols) }]
  }

  *map({ data }: BinanceResponse<BinanceOptionsDepthData>, localTimestamp: Date): IterableIterator<BookChange> {
    // The legacy feed uses event time when present. The newer feed uses transaction time even when both are present.
    const timestamp = this.options.channel === 'depth100' && data.E !== undefined ? data.E : data.T
    yield {
      type: 'book_change',
      symbol: data.s,
      exchange: 'binance-european-options',
      isSnapshot: true,
      bids: data.b.map(mapBookLevel),
      asks: data.a.map(mapBookLevel),
      timestamp: new Date(timestamp),
      localTimestamp
    }
  }
}

function mapBookLevel(level: BinanceBookLevel) {
  return { price: Number(level[0]), amount: Number(level[1]) }
}

class BinanceEuropeanOptionsBookTickerMapper implements Mapper<'binance-european-options', BookTicker> {
  canHandle(message: BinanceResponse<any>) {
    if (message.stream === undefined) {
      return false
    }

    return message.stream.endsWith('@bookTicker')
  }

  getFilters(symbols: string[] = []) {
    symbols = lowerCaseSymbols(symbols)

    return [
      {
        channel: 'bookTicker',
        symbols
      } as const
    ]
  }

  *map(message: BinanceResponse<BinanceOptionsBookTickerData>, localTimestamp: Date) {
    const bid = asQuoteSideOrUndefined(message.data.b, message.data.B)
    const ask = asQuoteSideOrUndefined(message.data.a, message.data.A)

    const bookTicker: BookTicker = {
      type: 'book_ticker',
      symbol: message.data.s,
      exchange: 'binance-european-options',
      bidPrice: bid?.price,
      bidAmount: bid?.amount,
      askPrice: ask?.price,
      askAmount: ask?.amount,
      timestamp: new Date(message.data.T),
      localTimestamp
    }

    yield bookTicker
  }
}

class BinanceEuropeanOptionSummaryMapper implements Mapper<'binance-european-options', OptionSummary> {
  private readonly _indexPrices = new Map<string, number>()
  private readonly _openInterests = new Map<string, number>()

  canHandle(message: BinanceResponse<any>) {
    if (message.stream === undefined) {
      return false
    }

    return message.stream.endsWith('@ticker') || message.stream.endsWith('@index') || message.stream.includes('@openInterest')
  }

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)

    return [
      {
        channel: 'ticker',
        symbols
      } as const,
      {
        channel: 'index',
        symbols: symbols.map((symbol) => `${symbol.split('-')[0]}USDT`)
      } as const,
      {
        channel: 'openInterest',
        symbols: symbols.map((symbol) => `${symbol.split('-')[0]}`)
      } as const
    ]
  }

  *map(
    message: BinanceResponse<BinanceOptionsTickerData | BinanceOptionsIndexData | BinanceOptionsOpenInterestData[]>,
    localTimestamp: Date
  ) {
    if (message.stream.endsWith('@index')) {
      const lastIndexPrice = Number((message.data as any).p)
      if (lastIndexPrice > 0) {
        this._indexPrices.set((message.data as any).s, lastIndexPrice)
      }
      return
    }

    if (message.stream.includes('@openInterest')) {
      for (let data of message.data as BinanceOptionsOpenInterestData[]) {
        const openInterest = asNonNegativeNumberOrUndefined(data.o)
        if (openInterest !== undefined) {
          this._openInterests.set(data.s, openInterest)
        }
      }

      return
    }

    const optionInfo = message.data as BinanceOptionsTickerData

    const [base, expiryPart, strikePrice, optionType] = optionInfo.s.split('-')

    const expirationDate = new Date(`20${expiryPart.slice(0, 2)}-${expiryPart.slice(2, 4)}-${expiryPart.slice(4, 6)}Z`)
    expirationDate.setUTCHours(8)

    const isPut = optionType === 'P'

    const underlyingIndex = `${base}USDT`

    const bid = asQuoteSideOrUndefined(optionInfo.bo, optionInfo.bq)
    const ask = asQuoteSideOrUndefined(optionInfo.ao, optionInfo.aq)

    const optionSummary: OptionSummary = {
      type: 'option_summary',
      symbol: optionInfo.s,
      exchange: 'binance-european-options',
      optionType: isPut ? 'put' : 'call',
      strikePrice: Number(strikePrice),
      expirationDate,

      bestBidPrice: bid?.price,
      bestBidAmount: bid?.amount,
      bestBidIV: bid !== undefined ? asPositiveNumberOrUndefined(optionInfo.b) : undefined,

      bestAskPrice: ask?.price,
      bestAskAmount: ask?.amount,
      bestAskIV: ask !== undefined ? asPositiveNumberOrUndefined(optionInfo.a) : undefined,

      lastPrice: asPositiveNumberOrUndefined(optionInfo.c),

      openInterest: this._openInterests.get(optionInfo.s),

      markPrice: asNonNegativeNumberOrUndefined(optionInfo.mp),
      markIV: asPositiveNumberOrUndefined(optionInfo.vo),

      delta: asNumberOrUndefined(optionInfo.d),
      gamma: asNumberOrUndefined(optionInfo.g),
      vega: asNumberOrUndefined(optionInfo.v),
      theta: asNumberOrUndefined(optionInfo.t),
      rho: undefined,

      underlyingPrice: this._indexPrices.get(underlyingIndex),
      underlyingIndex,

      timestamp: new Date(optionInfo.E),
      localTimestamp: localTimestamp
    }

    yield optionSummary
  }
}

class BinanceEuropeanOptionSummaryMapperV2 implements Mapper<'binance-european-options', OptionSummary> {
  private readonly _lastPrices = new Map<string, number>()
  private readonly _openInterests = new Map<string, number>()

  reset(symbols: readonly string[] | undefined) {
    resetSymbolState(this._lastPrices, symbols)
    // Open interest is published per underlying, such as btcusdt.
    const underlyings = symbols && new Set(symbols.map((symbol) => symbol.toUpperCase()))
    for (const symbol of this._openInterests.keys()) {
      if (underlyings === undefined || underlyings.has(`${symbol.split('-')[0]}USDT`)) {
        this._openInterests.delete(symbol)
      }
    }
  }

  canHandle(message: BinanceResponse<any>) {
    if (message.stream === undefined) {
      return false
    }

    return (
      message.stream.endsWith('@optionMarkPrice') ||
      message.stream.endsWith('@optionTicker') ||
      message.stream.includes('@optionOpenInterest')
    )
  }

  getFilters(symbols: string[] = []) {
    symbols = lowerCaseSymbols(symbols)
    const underlyings = symbols.map((symbol) => `${symbol.split('-')[0]}usdt`)

    return [
      {
        channel: 'optionMarkPrice',
        symbols: underlyings
      } as const,
      {
        channel: 'optionTicker',
        symbols
      } as const,
      {
        channel: 'optionOpenInterest',
        symbols: underlyings
      } as const
    ]
  }

  *map(
    message: BinanceResponse<BinanceOptionsMarkPriceData[] | BinanceOptionsTickerData | BinanceOptionsOpenInterestDataV2[]>,
    localTimestamp: Date
  ) {
    // Handle optionTicker messages to track last prices
    if (message.stream.endsWith('@optionTicker')) {
      const tickerData = message.data as BinanceOptionsTickerData
      const lastPrice = Number(tickerData.c)
      if (lastPrice > 0) {
        this._lastPrices.set(tickerData.s, lastPrice)
      }
      return
    }

    // Handle optionOpenInterest messages to track open interest
    if (message.stream.includes('@optionOpenInterest')) {
      const openInterestArray = message.data as BinanceOptionsOpenInterestDataV2[]
      for (let oi of openInterestArray) {
        const openInterest = asNonNegativeNumberOrUndefined(oi.o)
        if (openInterest !== undefined) {
          this._openInterests.set(oi.s, openInterest)
        }
      }
      return
    }

    // optionMarkPrice contains all data needed: greeks, IV, best bid/ask, mark price, and index price
    const markPriceArray = message.data as BinanceOptionsMarkPriceData[]
    for (let markData of markPriceArray) {
      const [base, expiryPart, strikePrice, optionType] = markData.s.split('-')

      const expirationDate = new Date(`20${expiryPart.slice(0, 2)}-${expiryPart.slice(2, 4)}-${expiryPart.slice(4, 6)}Z`)
      expirationDate.setUTCHours(8)

      const isPut = optionType === 'P'
      const underlyingIndex = `${base}USDT`

      const bid = asQuoteSideOrUndefined(markData.bo, markData.bq)
      const ask = asQuoteSideOrUndefined(markData.ao, markData.aq)

      const markPrice = asNonNegativeNumberOrUndefined(markData.mp)
      const markIV = asPositiveNumberOrUndefined(markData.vo)
      const delta = asNumberOrUndefined(markData.d)
      const gamma = asNumberOrUndefined(markData.g)
      const vega = asNumberOrUndefined(markData.v)
      const theta = asNumberOrUndefined(markData.t)
      const underlyingPrice = asPositiveNumberOrUndefined(markData.i) // Index price is included in mark price data

      const optionSummary: OptionSummary = {
        type: 'option_summary',
        symbol: markData.s,
        exchange: 'binance-european-options',
        optionType: isPut ? 'put' : 'call',
        strikePrice: Number(strikePrice),
        expirationDate,

        bestBidPrice: bid?.price,
        bestBidAmount: bid?.amount,
        bestBidIV: bid !== undefined ? asPositiveNumberOrUndefined(markData.b) : undefined,

        bestAskPrice: ask?.price,
        bestAskAmount: ask?.amount,
        bestAskIV: ask !== undefined ? asPositiveNumberOrUndefined(markData.a) : undefined,

        lastPrice: this._lastPrices.get(markData.s),

        openInterest: this._openInterests.get(markData.s),

        markPrice,
        markIV,

        delta,
        gamma,
        vega,
        theta,
        rho: undefined,

        underlyingPrice,
        underlyingIndex,

        timestamp: new Date(markData.E),
        localTimestamp: localTimestamp
      }

      yield optionSummary
    }
  }
}

type BinanceResponse<T> = {
  stream: string
  data: T
}

type BinanceOptionsTradeData = {
  e: 'trade'
  E: 1696118408137
  s: 'DOGE-231006-0.06-C'
  t: '15'
  p: '2.64'
  q: '0.01'
  b: '4647850284614262784'
  a: '4719907951072796672'
  T: 1696118408134
  S: '-1'
}

type BinanceOptionsDepthData = {
  E?: number
  T: number
  s: string
  b: BinanceBookLevel[]
  a: BinanceBookLevel[]
}

type BinanceOptionsTickerData = {
  e: '24hrTicker'
  E: 1696118400043
  T: 1696118400000
  s: 'BNB-231013-200-P'
  o: '1'
  h: '1'
  l: '0.9'
  c: '0.9'
  V: '11.08'
  A: '9.97'
  P: '-0.1'
  p: '-0.1'
  Q: '11'
  F: '0'
  L: '8'
  n: 1
  bo: '1'
  ao: '1.7'
  bq: '50'
  aq: '50'
  b: '0.35929501'
  a: '0.43317497'
  d: '-0.16872899'
  t: '-0.16779034'
  g: '0.0153237'
  v: '0.09935076'
  vo: '0.41658748'
  mp: '1.5'
  hl: '37.1'
  ll: '0.1'
  eep: '0'
}

type BinanceOptionsIndexData = { e: 'index'; E: 1696118400040; s: 'BNBUSDT'; p: '214.6133998' }

type BinanceOptionsOpenInterestData = { e: 'openInterest'; E: 1696118400042; s: 'XRP-231006-0.46-P'; o: '39480.0'; h: '20326.64319' }

type BinanceBookLevel = [string, string]

// V2 Types for new format (Dec 17, 2025+)
type BinanceOptionsTradeDataV2 = {
  e: 'trade'
  E: number // event time
  T: number // trade completed time
  s: string // option symbol
  t: number // trade ID
  p: string // price
  q: string // quantity
  X: 'MARKET' | 'BLOCK' // trade type
  S: 'BUY' | 'SELL' // direction
  m: boolean // is buyer market maker
}

type BinanceOptionsBookTickerData = {
  e: 'bookTicker'
  u: number // order book update ID
  s: string // symbol
  b: string // best bid price
  B: string // best bid qty
  a: string // best ask price
  A: string // best ask qty
  T: number // transaction time
  E: number // event time
}

type BinanceOptionsOpenInterestDataV2 = {
  e: 'openInterest'
  E: number // event time
  s: string // symbol
  o: string // open interest (quantity)
  h: string // open interest in notional value (USD)
}

type BinanceOptionsMarkPriceData = {
  s: string // option symbol
  mp: string // mark price
  E: number // event time
  e: 'markPrice'
  i: string // index price
  P: string // premium
  bo: string // best bid price
  ao: string // best ask price
  bq: string // best bid quantity
  aq: string // best ask quantity
  b: string // bid IV
  a: string // ask IV
  hl: string // high limit price
  ll: string // low limit price
  vo: string // mark IV
  rf: string // risk free rate
  d: string // delta
  t: string // theta
  g: string // gamma
  v: string // vega
}
