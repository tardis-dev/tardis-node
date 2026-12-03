import { asPositiveNumberOrUndefined, asQuoteSideOrUndefined } from '../handy.ts'
import { BookChange, BookTicker, DerivativeTicker, Liquidation, OptionSummary, Trade } from '../types.ts'
import { Mapper, PendingTickerInfoHelper } from './mapper.ts'
import { exchangeMappers } from './registry.ts'

// https://docs.deribit.com/v2/#subscriptions

export const deribitMappers = exchangeMappers({
  deribit: {
    trades: () => deribitTradesMapper,
    bookChanges: () => new DeribitBookChangeMapper(),
    derivativeTickers: () => new DeribitDerivativeTickerMapper(),
    optionsSummary: () => new DeribitOptionSummaryMapper(),
    liquidations: () => deribitLiquidationsMapper,
    bookTickers: () => deribitBookTickerMapper
  }
})

function deribitCasing(symbols: string[]) {
  return symbols.map((symbol) => {
    const upper = symbol.toUpperCase()
    const parts = upper.split('-')
    if (parts.length < 3) {
      return upper
    }

    // Decimal strikes use lowercase 'd' between digits in Deribit API names (e.g., 1d02 in options, 1d6_2d2 in combos).
    for (let i = 2; i < parts.length; i++) {
      parts[i] = parts[i].replace(/(?<=\d)D(?=\d)/g, 'd')
    }
    return parts.join('-')
  })
}

const deribitTradesMapper: Mapper<'deribit', Trade> = {
  canHandle(message: any) {
    const channel = message.params !== undefined ? (message.params.channel as string | undefined) : undefined
    if (channel === undefined) {
      return false
    }

    return channel.startsWith('trades')
  },

  getFilters(symbols: string[] = []) {
    symbols = deribitCasing(symbols)

    return [
      {
        channel: 'trades',
        symbols
      }
    ]
  },

  *map(message: DeribitTradesMessage, localTimestamp: Date): IterableIterator<Trade> {
    for (const deribitTrade of message.params.data) {
      yield {
        type: 'trade',
        symbol: deribitTrade.instrument_name.toUpperCase(),
        exchange: 'deribit',
        id: deribitTrade.trade_id,
        price: deribitTrade.price,
        amount: deribitTrade.amount,
        side: deribitTrade.direction,
        timestamp: new Date(deribitTrade.timestamp),
        localTimestamp: localTimestamp
      }
    }
  }
}

const mapBookLevel = (level: DeribitBookLevel) => {
  const price = level[1]
  const amount = level[0] === 'delete' ? 0 : level[2]

  return { price, amount }
}

class DeribitBookChangeMapper implements Mapper<'deribit', BookChange> {
  private readonly _snapshotChangeIds = new Map<string, number>()

  canHandle(message: any) {
    const channel = message.params && (message.params.channel as string | undefined)
    if (channel === undefined) {
      return false
    }

    return channel.startsWith('book')
  }

  getFilters(symbols: string[] = []) {
    symbols = deribitCasing(symbols)

    return [
      {
        channel: 'book' as const,
        symbols
      }
    ]
  }

  *map(message: DeribitBookMessage, localTimestamp: Date): IterableIterator<BookChange> {
    const deribitBookChange = message.params.data
    // Preserve legacy zero-ID snapshots; explicit changes may omit the link on duplicates.
    const isSnapshot =
      deribitBookChange.type === 'snapshot' ||
      deribitBookChange.prev_change_id === 0 ||
      (deribitBookChange.type === undefined && deribitBookChange.prev_change_id === undefined)

    if (isSnapshot) {
      this._snapshotChangeIds.set(deribitBookChange.instrument_name, deribitBookChange.change_id)
    } else {
      const snapshotChangeId = this._snapshotChangeIds.get(deribitBookChange.instrument_name)
      // Deribit can send queued changes already covered by the preceding snapshot.
      if (snapshotChangeId !== undefined && deribitBookChange.change_id <= snapshotChangeId) {
        return
      }
    }

    yield {
      type: 'book_change',
      symbol: deribitBookChange.instrument_name.toUpperCase(),
      exchange: 'deribit',
      isSnapshot,
      bids: deribitBookChange.bids.map(mapBookLevel),
      asks: deribitBookChange.asks.map(mapBookLevel),
      timestamp: new Date(deribitBookChange.timestamp),
      localTimestamp: localTimestamp
    }
  }
}

class DeribitDerivativeTickerMapper implements Mapper<'deribit', DerivativeTicker> {
  private readonly pendingTickerInfoHelper = new PendingTickerInfoHelper()

  canHandle(message: any) {
    const channel = message.params && (message.params.channel as string | undefined)
    if (channel === undefined) {
      return false
    }

    return channel.startsWith('ticker') && (message.params.data.greeks === undefined || message.params.data.combo_state === 'active')
  }

  getFilters(symbols: string[] = []) {
    symbols = deribitCasing(symbols)

    return [
      {
        channel: 'ticker',
        symbols
      } as const
    ]
  }

  *map(message: DeribitTickerMessage, localTimestamp: Date): IterableIterator<DerivativeTicker> {
    const deribitTicker = message.params.data
    // Deribit spot pairs (e.g., BTC_USDC) contain no '-'; exclude them so only derivatives (perpetuals, futures, spreads/combos) emit.
    if (!deribitTicker.instrument_name.includes('-')) {
      return
    }

    const pendingTickerInfo = this.pendingTickerInfoHelper.getPendingTickerInfo(deribitTicker.instrument_name.toUpperCase(), 'deribit')

    // Deribit perpetuals use continuous funding (no discrete fundingTimestamp or predictedFundingRate); current_funding is the instantaneous 8h-scaled rate.
    pendingTickerInfo.updateFundingRate(deribitTicker.current_funding)
    pendingTickerInfo.updateIndexPrice(deribitTicker.index_price)
    pendingTickerInfo.updateMarkPrice(deribitTicker.mark_price)
    pendingTickerInfo.updateOpenInterest(deribitTicker.open_interest)
    pendingTickerInfo.updateLastPrice(deribitTicker.last_price)
    pendingTickerInfo.updateTimestamp(new Date(deribitTicker.timestamp))

    if (pendingTickerInfo.hasChanged()) {
      yield pendingTickerInfo.getSnapshot(localTimestamp)
    }
  }
}

class DeribitOptionSummaryMapper implements Mapper<'deribit', OptionSummary> {
  getFilters(symbols: string[] = []) {
    symbols = deribitCasing(symbols)

    return [
      {
        channel: 'ticker',
        symbols
      } as const
    ]
  }

  canHandle(message: any) {
    const channel = message.params && message.params.channel
    if (channel === undefined) {
      return false
    }

    return (
      channel.startsWith('ticker') &&
      (message.params.data.instrument_name.endsWith('-P') || message.params.data.instrument_name.endsWith('-C'))
    )
  }

  *map(message: DeribitOptionTickerMessage, localTimestamp: Date) {
    //MATIC_USDC-9MAR24-1d02-C
    const optionInfo = message.params.data

    //e.g., BTC-8JUN20-8750-P
    const symbolParts = optionInfo.instrument_name.split('-')

    const isPut = symbolParts[3] === 'P'

    let strikePriceString = symbolParts[2]
    if (strikePriceString.includes('d')) {
      strikePriceString = strikePriceString.replace('d', '.')
    }
    const strikePrice = Number(strikePriceString)
    const expirationDate = new Date(symbolParts[1] + 'Z')
    expirationDate.setUTCHours(8)

    const bid = asQuoteSideOrUndefined(optionInfo.best_bid_price, optionInfo.best_bid_amount)
    const ask = asQuoteSideOrUndefined(optionInfo.best_ask_price, optionInfo.best_ask_amount)

    const optionSummary: OptionSummary = {
      type: 'option_summary',
      symbol: optionInfo.instrument_name.toUpperCase(),
      exchange: 'deribit',
      optionType: isPut ? 'put' : 'call',
      strikePrice,
      expirationDate,

      bestBidPrice: bid?.price,
      bestBidAmount: bid?.amount,
      bestBidIV: bid !== undefined ? asPositiveNumberOrUndefined(optionInfo.bid_iv) : undefined,

      bestAskPrice: ask?.price,
      bestAskAmount: ask?.amount,
      bestAskIV: ask !== undefined ? asPositiveNumberOrUndefined(optionInfo.ask_iv) : undefined,

      lastPrice: asPositiveNumberOrUndefined(optionInfo.last_price),
      openInterest: optionInfo.open_interest,

      markPrice: optionInfo.mark_price,
      markIV: asPositiveNumberOrUndefined(optionInfo.mark_iv),

      delta: optionInfo.greeks.delta,
      gamma: optionInfo.greeks.gamma,
      vega: optionInfo.greeks.vega,
      theta: optionInfo.greeks.theta,
      rho: optionInfo.greeks.rho,

      underlyingPrice: asPositiveNumberOrUndefined(optionInfo.underlying_price),
      underlyingIndex: optionInfo.underlying_index,

      timestamp: new Date(optionInfo.timestamp),
      localTimestamp: localTimestamp
    }

    yield optionSummary
  }
}

const deribitLiquidationsMapper: Mapper<'deribit', Liquidation> = {
  canHandle(message: any) {
    const channel = message.params !== undefined ? (message.params.channel as string | undefined) : undefined
    if (channel === undefined) {
      return false
    }

    return channel.startsWith('trades')
  },

  getFilters(symbols: string[] = []) {
    symbols = deribitCasing(symbols)

    return [
      {
        channel: 'trades',
        symbols
      }
    ]
  },

  *map(message: DeribitTradesMessage, localTimestamp: Date): IterableIterator<Liquidation> {
    for (const deribitTrade of message.params.data) {
      if (deribitTrade.liquidation !== undefined) {
        let side
        // "T" when liquidity taker side was under liquidation
        if (deribitTrade.liquidation === 'T') {
          side = deribitTrade.direction
        } else {
          // "M" when maker (passive) side of trade was under liquidation
          side = deribitTrade.direction === 'buy' ? ('sell' as const) : ('buy' as const)
        }
        yield {
          type: 'liquidation',
          symbol: deribitTrade.instrument_name.toUpperCase(),
          exchange: 'deribit',
          id: deribitTrade.trade_id,
          price: deribitTrade.price,
          amount: deribitTrade.amount,
          side,
          timestamp: new Date(deribitTrade.timestamp),
          localTimestamp: localTimestamp
        }
      }
    }
  }
}

const deribitBookTickerMapper: Mapper<'deribit', BookTicker> = {
  canHandle(message: any) {
    const channel = message.params !== undefined ? (message.params.channel as string | undefined) : undefined
    if (channel === undefined) {
      return false
    }

    return channel.startsWith('ticker')
  },

  getFilters(symbols: string[] = []) {
    symbols = deribitCasing(symbols)

    return [
      {
        channel: 'ticker',
        symbols
      }
    ]
  },

  *map(message: DeribitTickerMessage, localTimestamp: Date): IterableIterator<BookTicker> {
    const deribitTicker = message.params.data
    // Deribit combos and futures spreads can quote at 0 or negative prices; size > 0 decides side presence.
    const ask = asQuoteSideOrUndefined(deribitTicker.best_ask_price, deribitTicker.best_ask_amount, { allowNonPositivePrice: true })
    const bid = asQuoteSideOrUndefined(deribitTicker.best_bid_price, deribitTicker.best_bid_amount, { allowNonPositivePrice: true })

    const ticker: BookTicker = {
      type: 'book_ticker',
      symbol: deribitTicker.instrument_name.toUpperCase(),
      exchange: 'deribit',

      askAmount: ask?.amount,
      askPrice: ask?.price,
      bidPrice: bid?.price,
      bidAmount: bid?.amount,

      timestamp: new Date(deribitTicker.timestamp),
      localTimestamp: localTimestamp
    }

    yield ticker
  }
}

type DeribitMessage = {
  params: {
    channel: string
  }
}

type DeribitTradesMessage = DeribitMessage & {
  params: {
    data: {
      trade_id: string
      instrument_name: string
      timestamp: number
      direction: 'buy' | 'sell'
      price: number
      amount: number
      trade_seq: number
      liquidation?: 'M' | 'T' | 'MT'
    }[]
  }
}

type DeribitBookLevel = ['new' | 'change' | 'delete', number, number]

type DeribitBookMessage = DeribitMessage & {
  params: {
    data: {
      timestamp: number
      instrument_name: string
      change_id: number
      prev_change_id?: number
      bids: DeribitBookLevel[]
      asks: DeribitBookLevel[]
      type?: 'snapshot' | 'change'
    }
  }
}

type DeribitTickerMessage = DeribitMessage & {
  params: {
    data: {
      timestamp: number
      open_interest: number
      last_price: number | undefined
      mark_price: number
      instrument_name: string
      index_price: number
      current_funding?: number
      funding_8h?: number
      best_bid_price: number | undefined
      best_bid_amount: number | undefined
      best_ask_price: number | undefined
      best_ask_amount: number | undefined
    }
  }
}

type DeribitOptionTickerMessage = DeribitTickerMessage & {
  params: {
    data: {
      underlying_price: number
      underlying_index: string
      timestamp: number
      open_interest: number
      mark_price: number
      mark_iv: number
      last_price: number | null
      greeks: { vega: number; theta: number; rho: number; gamma: number; delta: number }
      bid_iv: number | undefined
      ask_iv: number | undefined
    }
  }
}
