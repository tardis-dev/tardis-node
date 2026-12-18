import { asNonNegativeNumberOrUndefined, asPositiveNumberOrUndefined, asQuoteSideOrUndefined } from '../handy.ts'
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

function isSingleOption(symbol: string) {
  return symbol.endsWith('-C') || symbol.endsWith('-P')
}

// Spot has no dash and futures have one. Only combos and single options have more.
// Deribit can omit combo_state even when a combo publishes a new price.
function isCombo(symbol: string) {
  return symbol.split('-').length > 2 && !isSingleOption(symbol)
}

// Deribit writes decimal strikes with a lowercase d, as in BTC-27DEC26-1d5-C. Combo names used an uppercase D until April 2026 and a lowercase d since February 2026, so filters keep both spellings.
// Deribit ignores a subscription to an instrument that does not exist.
function deribitCasing(symbols: string[]) {
  return symbols.flatMap((symbol) => {
    const upperCaseSymbol = symbol.toUpperCase()
    const decimalSymbol = upperCaseSymbol.replace(/(?<=\d)D(?=\d)/g, 'd')

    if (isSingleOption(upperCaseSymbol) || decimalSymbol === upperCaseSymbol) {
      return [decimalSymbol]
    }

    return [upperCaseSymbol, decimalSymbol]
  })
}

function deribitChannel(channel: 'trades' | 'book' | 'ticker') {
  return {
    canHandle(message: DeribitMessage) {
      const name = message.params === undefined ? undefined : message.params.channel
      return name !== undefined && name.startsWith(channel)
    },
    getFilters(symbols: string[] = []) {
      return [{ channel, symbols: deribitCasing(symbols) }]
    }
  }
}

const tradesChannel = deribitChannel('trades')
const bookChannel = deribitChannel('book')
const tickerChannel = deribitChannel('ticker')

const deribitTradesMapper: Mapper<'deribit', Trade> = {
  ...tradesChannel,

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

  readonly canHandle = bookChannel.canHandle
  readonly getFilters = bookChannel.getFilters;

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
  private readonly pendingTickerInfoHelper = new PendingTickerInfoHelper({
    allowNonPositivePrice: isCombo
  })

  readonly getFilters = tickerChannel.getFilters

  // Spot pairs have no dash in their names and are not derivatives.
  canHandle(message: DeribitTickerMessage) {
    return (
      tickerChannel.canHandle(message) &&
      message.params.data.instrument_name.includes('-') &&
      (message.params.data.greeks === undefined || message.params.data.combo_state === 'active')
    )
  }

  *map(message: DeribitTickerMessage, localTimestamp: Date): IterableIterator<DerivativeTicker> {
    const deribitTicker = message.params.data
    const pendingTickerInfo = this.pendingTickerInfoHelper.getPendingTickerInfo(deribitTicker.instrument_name.toUpperCase(), 'deribit')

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
  readonly getFilters = tickerChannel.getFilters

  canHandle(message: DeribitTickerMessage) {
    return tickerChannel.canHandle(message) && isSingleOption(message.params.data.instrument_name)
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
      openInterest: asNonNegativeNumberOrUndefined(optionInfo.open_interest),

      markPrice: asNonNegativeNumberOrUndefined(optionInfo.mark_price),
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
  ...tradesChannel,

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
  ...tickerChannel,

  *map(message: DeribitTickerMessage, localTimestamp: Date): IterableIterator<BookTicker> {
    const deribitTicker = message.params.data
    // Deribit combos and spreads quote at zero or below, and single options at zero. A positive size distinguishes a real quote from an empty side.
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
  params?: {
    channel?: string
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
      greeks?: unknown
      combo_state?: string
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
