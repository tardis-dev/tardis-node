import { asNumberOrUndefined, asPositiveNumberOrUndefined, asQuoteSideOrUndefined, upperCaseSymbols } from '../handy.ts'
import { BookChange, BookTicker, DerivativeTicker, Liquidation, OptionSummary, Trade } from '../types.ts'
import { Mapper, PendingTickerInfoHelper } from './mapper.ts'
import { exchangeMappers, mapper } from './registry.ts'

// https://www.cryptofacilities.com/resources/hc/en-us/categories/115000132213-API

const CRYPTOFACILITIES_RELATIVE_FUNDING_SWITCH_DATE = new Date('2022-09-29T00:00:00.000Z')

export const cryptofacilitiesMappers = exchangeMappers({
  cryptofacilities: {
    trades: () => cryptofacilitiesTradesMapper,
    bookChanges: () => cryptofacilitiesBookChangeMapper,
    derivativeTickers: mapper([
      {
        until: CRYPTOFACILITIES_RELATIVE_FUNDING_SWITCH_DATE,
        use: () => new CryptofacilitiesDerivativeTickerMapper({ useRelativeFundingRate: false })
      },
      { use: () => new CryptofacilitiesDerivativeTickerMapper({ useRelativeFundingRate: true }) }
    ]),
    optionsSummary: () => new CryptofacilitiesOptionsSummaryMapper(),
    liquidations: () => cryptofacilitiesLiquidationsMapper,
    bookTickers: () => new CryptofacilitiesBookTickerMapper()
  }
})

const cryptofacilitiesTradesMapper: Mapper<'cryptofacilities', Trade> = {
  canHandle(message: CryptofacilitiesMessage) {
    return message.feed === 'trade' && message.event === undefined
  },

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)

    return [
      {
        channel: 'trade',
        symbols
      }
    ]
  },

  *map(trade: CryptofacilitiesTrade, localTimestamp: Date): IterableIterator<Trade> {
    yield {
      type: 'trade',
      symbol: trade.product_id,
      exchange: 'cryptofacilities',
      id: trade.uid,
      price: trade.price,
      amount: trade.qty,
      side: trade.side,
      timestamp: new Date(trade.time),
      localTimestamp: localTimestamp
    }
  }
}

const mapBookLevel = ({ price, qty }: CryptofacilitiesBookLevel) => {
  return { price, amount: qty < 0 ? 0 : qty }
}

const cryptofacilitiesBookChangeMapper: Mapper<'cryptofacilities', BookChange> = {
  canHandle(message: CryptofacilitiesMessage) {
    return message.event === undefined && (message.feed === 'book' || message.feed === 'book_snapshot')
  },

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)

    return [
      {
        channel: 'book',
        symbols
      },
      {
        channel: 'book_snapshot',
        symbols
      }
    ]
  },

  *map(message: CryptofacilitiesBookSnapshot | CryptofacilitiesBookUpdate, localTimestamp: Date): IterableIterator<BookChange> {
    if (message.feed === 'book_snapshot') {
      yield {
        type: 'book_change',
        symbol: message.product_id,
        exchange: 'cryptofacilities',
        isSnapshot: true,
        bids: message.bids.map(mapBookLevel),
        asks: message.asks.map(mapBookLevel),
        timestamp: message.timestamp !== undefined ? new Date(message.timestamp) : localTimestamp,
        localTimestamp: localTimestamp
      }
    } else {
      const isAsk = message.side === 'sell'
      const update = [
        {
          price: message.price,
          amount: message.qty < 0 ? 0 : message.qty
        }
      ]

      yield {
        type: 'book_change',
        symbol: message.product_id,
        exchange: 'cryptofacilities',
        isSnapshot: false,
        bids: isAsk ? [] : update,
        asks: isAsk ? update : [],
        timestamp: message.timestamp !== undefined ? new Date(message.timestamp) : localTimestamp,
        localTimestamp: localTimestamp
      }
    }
  }
}

class CryptofacilitiesDerivativeTickerMapper implements Mapper<'cryptofacilities', DerivativeTicker> {
  private readonly _useRelativeFundingRate: boolean

  constructor({ useRelativeFundingRate }: { useRelativeFundingRate: boolean }) {
    this._useRelativeFundingRate = useRelativeFundingRate
  }

  private readonly pendingTickerInfoHelper = new PendingTickerInfoHelper()
  canHandle(message: CryptofacilitiesMessage): message is CryptofacilitiesFuturesTicker {
    return message.feed === 'ticker' && message.event === undefined && message.product_id.startsWith('OF_') === false
  }

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)

    return [
      {
        channel: 'ticker',
        symbols
      } as const
    ]
  }

  *map(ticker: CryptofacilitiesFuturesTicker, localTimestamp: Date): IterableIterator<DerivativeTicker> {
    const pendingTickerInfo = this.pendingTickerInfoHelper.getPendingTickerInfo(ticker.product_id, 'cryptofacilities')

    if (ticker.next_funding_rate_time === 0) {
      return
    }

    if (this._useRelativeFundingRate) {
      pendingTickerInfo.updateFundingRate(ticker.relative_funding_rate)
      pendingTickerInfo.updatePredictedFundingRate(ticker.relative_funding_rate_prediction)
    } else {
      pendingTickerInfo.updateFundingRate(ticker.funding_rate)
      pendingTickerInfo.updatePredictedFundingRate(ticker.funding_rate_prediction)
    }
    pendingTickerInfo.updateFundingTimestamp(
      ticker.next_funding_rate_time !== undefined ? new Date(ticker.next_funding_rate_time) : undefined
    )
    pendingTickerInfo.updateIndexPrice(ticker.index)
    pendingTickerInfo.updateMarkPrice(ticker.markPrice)
    pendingTickerInfo.updateOpenInterest(ticker.openInterest)
    pendingTickerInfo.updateLastPrice(asPositiveNumberOrUndefined(ticker.last))
    pendingTickerInfo.updateTimestamp(new Date(ticker.time))

    if (pendingTickerInfo.hasChanged()) {
      yield pendingTickerInfo.getSnapshot(localTimestamp)
    }
  }
}

class CryptofacilitiesOptionsSummaryMapper implements Mapper<'cryptofacilities', OptionSummary> {
  canHandle(message: CryptofacilitiesMessage): message is CryptofacilitiesOptionTicker {
    return message.feed === 'ticker' && message.event === undefined && message.product_id.startsWith('OF_')
  }

  getFilters(symbols: string[] = []) {
    return [
      {
        channel: 'ticker',
        symbols: upperCaseSymbols(symbols)
      } as const
    ]
  }

  *map(ticker: CryptofacilitiesOptionTicker, localTimestamp: Date): IterableIterator<OptionSummary> {
    const symbolParts = ticker.product_id.split('_')
    const optionType = symbolParts.at(-1)
    const bid = asQuoteSideOrUndefined(ticker.bid, ticker.bid_size)
    const ask = asQuoteSideOrUndefined(ticker.ask, ticker.ask_size)

    yield {
      type: 'option_summary',
      symbol: ticker.product_id,
      exchange: 'cryptofacilities',
      optionType: optionType === 'P' ? 'put' : 'call',
      strikePrice: Number(symbolParts.at(-2)),
      expirationDate: new Date(ticker.maturityTime),

      bestBidPrice: bid?.price,
      bestBidAmount: bid?.amount,
      bestBidIV: bid !== undefined ? asPositiveNumberOrUndefined(ticker.bid_iv) : undefined,

      bestAskPrice: ask?.price,
      bestAskAmount: ask?.amount,
      bestAskIV: ask !== undefined ? asPositiveNumberOrUndefined(ticker.ask_iv) : undefined,

      lastPrice: asPositiveNumberOrUndefined(ticker.last),
      openInterest: asNumberOrUndefined(ticker.openInterest),

      markPrice: asNumberOrUndefined(ticker.markPrice),
      markIV: asPositiveNumberOrUndefined(ticker.mark_iv),

      delta: asNumberOrUndefined(ticker.greeks.delta),
      gamma: asNumberOrUndefined(ticker.greeks.gamma),
      vega: asNumberOrUndefined(ticker.greeks.vega),
      theta: asNumberOrUndefined(ticker.greeks.theta),
      rho: asNumberOrUndefined(ticker.greeks.rho),

      underlyingPrice: asPositiveNumberOrUndefined(ticker.index),
      underlyingIndex: ticker.pair,

      timestamp: new Date(ticker.time),
      localTimestamp
    }
  }
}

const cryptofacilitiesLiquidationsMapper: Mapper<'cryptofacilities', Liquidation> = {
  canHandle(message: CryptofacilitiesMessage) {
    return message.feed === 'trade' && message.event === undefined && message.type === 'liquidation'
  },

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)

    return [
      {
        channel: 'trade',
        symbols
      }
    ]
  },

  *map(liquidationTrade: CryptofacilitiesTrade, localTimestamp: Date): IterableIterator<Liquidation> {
    yield {
      type: 'liquidation',
      symbol: liquidationTrade.product_id,
      exchange: 'cryptofacilities',
      id: liquidationTrade.uid,
      price: liquidationTrade.price,
      amount: liquidationTrade.qty,
      side: liquidationTrade.side,
      timestamp: new Date(liquidationTrade.time),
      localTimestamp: localTimestamp
    }
  }
}

class CryptofacilitiesBookTickerMapper implements Mapper<'cryptofacilities', BookTicker> {
  // Options trade only through RFQ, so their ticker never carries a public best bid or offer.
  canHandle(message: CryptofacilitiesMessage): message is CryptofacilitiesFuturesTicker {
    return message.feed === 'ticker' && message.event === undefined && message.product_id.startsWith('OF_') === false
  }

  getFilters(symbols: string[] = []) {
    return [
      {
        channel: 'ticker',
        symbols: upperCaseSymbols(symbols)
      } as const
    ]
  }

  *map(cryptofacilitiesTicker: CryptofacilitiesFuturesTicker, localTimestamp: Date): IterableIterator<BookTicker> {
    yield {
      type: 'book_ticker',
      symbol: cryptofacilitiesTicker.product_id,
      exchange: 'cryptofacilities',
      askAmount: asPositiveNumberOrUndefined(cryptofacilitiesTicker.ask_size),
      askPrice: asPositiveNumberOrUndefined(cryptofacilitiesTicker.ask),
      bidPrice: asPositiveNumberOrUndefined(cryptofacilitiesTicker.bid),
      bidAmount: asPositiveNumberOrUndefined(cryptofacilitiesTicker.bid_size),
      timestamp: new Date(cryptofacilitiesTicker.time),
      localTimestamp: localTimestamp
    }
  }
}

type CryptofacilitiesMessage = CryptofacilitiesTrade | CryptofacilitiesTicker | CryptofacilitiesBookSnapshot | CryptofacilitiesBookUpdate

type CryptofacilitiesTrade = {
  feed: 'trade'
  type: 'liquidation' | 'fill' | 'rfq'
  uid: string | undefined
  event: undefined
  product_id: string
  side: 'buy' | 'sell'
  time: number
  qty: number
  price: number
}

type CryptofacilitiesTicker = CryptofacilitiesFuturesTicker | CryptofacilitiesOptionTicker

type CryptofacilitiesFuturesTicker =
  | {
      feed: 'ticker'
      event: undefined
      product_id: string
      index: number
      last: number
      openInterest: number
      markPrice: number
      funding_rate: number | undefined
      funding_rate_prediction: number | undefined
      next_funding_rate_time: number | undefined
      time: number
      bid: number | undefined
      ask: number | undefined
      bid_size: number | undefined
      ask_size: number | undefined
      relative_funding_rate: undefined
      relative_funding_rate_prediction: undefined
    }
  | {
      time: 1680307200005
      product_id: 'PF_1INCHUSD'
      event: undefined
      funding_rate: -1.861241614653e-6
      funding_rate_prediction: -4.87669653882e-6
      relative_funding_rate: number | undefined
      relative_funding_rate_prediction: number | undefined
      next_funding_rate_time: 1680307200000
      feed: 'ticker'
      bid: 0.5609
      ask: 0.5621
      bid_size: 1123.0
      ask_size: 8931.0
      volume: 10902.0
      dtm: 0
      leverage: '10x'
      index: 0.56158
      premium: -0.0
      last: 0.5594
      change: -1.0086710316758118
      suspended: false
      tag: 'perpetual'
      pair: '1INCH:USD'
      openInterest: 27481.0
      markPrice: 0.56147544277
      maturityTime: 0
      post_only: false
      volumeQuote: 6028.1795
    }

/** @see https://docs.kraken.com/exchange/api-reference/futures-websocket/ticker */
type CryptofacilitiesOptionTicker = {
  feed: 'ticker'
  event?: undefined
  product_id: string
  time: number
  bid: number
  ask: number
  bid_size: number
  ask_size: number
  volume: number
  dtm: number
  index: number
  last: number
  change: number
  suspended: boolean
  tag: string
  pair: string
  openInterest: number
  markPrice: number
  maturityTime: number
  post_only: boolean
  volumeQuote: number
  bid_iv: number
  ask_iv: number
  mark_iv: number
  extrinsic_value: number
  leverage: string
  open: number
  high: number
  low: number
  greeks: {
    iv?: number
    delta: number
    gamma: number
    vega: number
    theta: number
    rho: number
  }
}

type CryptofacilitiesBookLevel = {
  price: number
  qty: number
}

type CryptofacilitiesBookSnapshot = {
  feed: 'book_snapshot'
  event: undefined
  product_id: string
  timestamp: number | undefined
  bids: CryptofacilitiesBookLevel[]
  asks: CryptofacilitiesBookLevel[]
}

type CryptofacilitiesBookUpdate = {
  feed: 'book'
  event: undefined
  product_id: string
  side: 'buy' | 'sell'
  price: number
  qty: number
  timestamp: number | undefined
}
