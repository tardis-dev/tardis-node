import { BookChange, BookPriceLevel, BookTicker, DerivativeTicker, Trade } from '../types.ts'
import { type IdentifiedTrade, Mapper, PendingTickerInfoHelper, RecentTrades } from './mapper.ts'
import { exchangeMappers, mapper } from './registry.ts'

const HYPERLIQUID_FAST_BOOK_SWITCH_DATE = new Date('2026-06-17T00:00:00.000Z')
const HYPERLIQUID_L2_SWITCH_DATE = new Date('2026-12-14T00:00:00.000Z')
// recorded live trades arrive within seconds of their block time (at most 13 s in sampled days of 2024-2026)
const HYPERLIQUID_MAX_LIVE_TRADE_DELAY_MS = 30 * 1000

export const hyperliquidMappers = exchangeMappers({
  hyperliquid: {
    trades: () => new HyperliquidTradesMapper(),
    bookChanges: mapper([
      { until: HYPERLIQUID_FAST_BOOK_SWITCH_DATE, use: () => new HyperliquidBookChangeMapper('l2Book') },
      { until: HYPERLIQUID_L2_SWITCH_DATE, use: () => new HyperliquidBookChangeMapper('fastBook') },
      { use: () => new HyperliquidL2BookChangeMapper() }
    ]),
    derivativeTickers: () => new HyperliquidDerivativeTickerMapper(),
    bookTickers: () => new HyperliquidBookTickerMapper()
  }
})

const KILO_SYMBOLS = ['kPEPE', 'kSHIB', 'kBONK', 'kFLOKI', 'kLUNC', 'kDOGS', 'kNEIRO']

function getApiSymbolId(symbol: string) {
  const potentialKSymbol = symbol.charAt(0).toLowerCase() + symbol.slice(1)
  if (KILO_SYMBOLS.includes(potentialKSymbol)) {
    return potentialKSymbol
  }

  if (symbol.includes(':')) {
    const [prefix, suffix] = symbol.split(':')
    return prefix.toLowerCase() + ':' + suffix
  }

  return symbol
}
function getSymbols(symbols: string[]) {
  return symbols.map(getApiSymbolId)
}
class HyperliquidTradesMapper implements Mapper<'hyperliquid', Trade> {
  private readonly _history = new RecentTrades()
  private _subscribedCoin?: string

  canHandle(message: HyperliquidTradeMessage | TradeSubscriptionReply) {
    return (
      message.channel === 'trades' ||
      (message.channel === 'subscriptionResponse' && message.data.method === 'subscribe' && message.data.subscription.type === 'trades')
    )
  }

  getFilters(symbols: string[] = []) {
    symbols = getSymbols(symbols)

    return [
      {
        channel: 'trades',
        symbols
      }
    ]
  }

  *map(message: HyperliquidTradeMessage | TradeSubscriptionReply, localTimestamp: Date): IterableIterator<Trade> {
    // On the live socket the reply precedes the recent trades, even if they all
    // belong to one block. An empty history also consumes the reply.
    if (message.channel === 'subscriptionResponse') {
      this._subscribedCoin = message.data.subscription.coin
      return
    }

    const subscribedCoin = this._subscribedCoin
    this._subscribedCoin = undefined
    const first = message.data[0]
    if (!first) return

    // Filtered replay has no subscription replies. A live message contains
    // one block, and a recent single-block history can look identical.
    const isRecentTradesSnapshot =
      first.coin === subscribedCoin ||
      message.data.some((trade) => trade.time !== first.time) ||
      localTimestamp.valueOf() - first.time > HYPERLIQUID_MAX_LIVE_TRADE_DELAY_MS

    if (isRecentTradesSnapshot) {
      yield* this._history.recover(message.data.map((t) => this._mapTrade(t, localTimestamp)))
      return
    }

    for (const t of message.data) {
      const trade = this._mapTrade(t, localTimestamp)
      if (this._history.acceptUpdate(trade)) yield trade
    }
  }

  private _mapTrade(trade: HyperliquidTrade, localTimestamp: Date): IdentifiedTrade {
    return {
      type: 'trade',
      symbol: trade.coin.toUpperCase(),
      exchange: 'hyperliquid',
      id: trade.tid.toString(),
      price: Number(trade.px),
      amount: Number(trade.sz),
      side: trade.side === 'B' ? 'buy' : 'sell',
      timestamp: new Date(trade.time),
      localTimestamp
    }
  }
}

function mapHyperliquidLevel(level: HyperliquidWsLevel) {
  return {
    price: Number(level.px),
    amount: Number(level.sz)
  }
}
class HyperliquidBookChangeMapper implements Mapper<'hyperliquid', BookChange> {
  constructor(private readonly filterChannel: HyperliquidBookChannel) {}

  canHandle(message: HyperliquidWsBookMessage) {
    // Hyperliquid returns channel=l2Book for both live feeds and marks only the fast feed with data.fast=true.
    // The recorder rewrites that channel to fastBook so historical data can distinguish the two feeds.
    const isFastBook = message.channel === 'fastBook' || (message.channel === 'l2Book' && message.data.fast === true)

    return this.filterChannel === 'fastBook' ? isFastBook : message.channel === 'l2Book' && isFastBook === false
  }

  getFilters(symbols: string[] = []) {
    symbols = getSymbols(symbols)

    return [
      {
        channel: this.filterChannel,
        symbols
      }
    ]
  }

  *map(message: HyperliquidWsBookMessage, localTimestamp: Date): IterableIterator<BookChange> {
    yield {
      type: 'book_change',
      symbol: message.data.coin.toUpperCase(),
      exchange: 'hyperliquid',
      isSnapshot: true,
      bids: (message.data.levels[0] ? message.data.levels[0] : []).map(mapHyperliquidLevel),
      asks: (message.data.levels[1] ? message.data.levels[1] : []).map(mapHyperliquidLevel),
      timestamp: new Date(message.data.time),
      localTimestamp
    }
  }
}

class HyperliquidL2BookChangeMapper implements Mapper<'hyperliquid', BookChange> {
  private readonly _books = new Map<string, HyperliquidL2Book>()

  canHandle(message: HyperliquidL2Message) {
    return message.channel === 'l2'
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: 'l2', symbols: getSymbols(symbols) }]
  }

  *map({ data }: HyperliquidL2Message, localTimestamp: Date): IterableIterator<BookChange> {
    // Hyperliquid sends incremental updates in `u` and full snapshots in `s`.
    if ('u' in data) {
      const book = this._books.get(data.u.c)
      // Diffs can arrive after a snapshot that already covers their exchange timestamp.
      if (book === undefined || data.u.t <= book.snapshotTime) {
        return
      }

      const bid = this.applyUpdates(data.u, book.bid, 'bid')
      const ask = this.applyUpdates(data.u, book.ask, 'ask')
      const bookChange: BookChange = {
        type: 'book_change',
        symbol: data.u.c.toUpperCase(),
        exchange: 'hyperliquid',
        isSnapshot: false,
        bids: bid.changes,
        asks: ask.changes,
        timestamp: new Date(data.u.t),
        localTimestamp
      }
      this._books.set(data.u.c, {
        snapshotTime: book.snapshotTime,
        bid: bid.prices,
        ask: ask.prices
      })
      yield bookChange
      return
    }

    const bookChange: BookChange = {
      type: 'book_change',
      symbol: data.s.coin.toUpperCase(),
      exchange: 'hyperliquid',
      isSnapshot: true,
      bids: data.s.levels[0].map(mapHyperliquidLevel),
      asks: data.s.levels[1].map(mapHyperliquidLevel),
      timestamp: new Date(data.s.time),
      localTimestamp
    }
    this._books.set(data.s.coin, {
      snapshotTime: data.s.time,
      bid: bookChange.bids.map(({ price }) => price).sort((a, b) => b - a),
      ask: bookChange.asks.map(({ price }) => price).sort((a, b) => a - b)
    })
    yield bookChange
  }

  private applyUpdates(diff: HyperliquidL2Diff, previousPrices: number[], side: 'bid' | 'ask') {
    const updates = diff.l[side === 'bid' ? 0 : 1]
    const removals = diff.r[side === 'bid' ? 0 : 1]
    const changes: BookPriceLevel[] = []

    if (updates.length === 0 && removals.length === 0) {
      return {
        prices: previousPrices,
        changes
      }
    }

    const prices = new Set(previousPrices)
    // Every removal index refers to the same previous book, even when several levels are removed.
    for (const index of removals) {
      if (previousPrices[index] === undefined) {
        throw new Error(`Hyperliquid l2 removal index ${index} is outside the previous book (${previousPrices.length} levels)`)
      }
      prices.delete(previousPrices[index])
      changes.push({
        price: previousPrices[index],
        amount: 0
      })
    }

    for (const { p, s } of updates) {
      const price = Number(p)
      prices.add(price)
      changes.push({
        price,
        amount: Number(s)
      })
    }

    return {
      prices: [...prices].sort(side === 'bid' ? (a, b) => b - a : (a, b) => a - b),
      changes
    }
  }
}

class HyperliquidBookTickerMapper implements Mapper<'hyperliquid', BookTicker> {
  canHandle(message: HyperliquidBboMessage) {
    return message.channel === 'bbo'
  }

  getFilters(symbols: string[] = []) {
    symbols = getSymbols(symbols)

    return [
      {
        channel: 'bbo',
        symbols
      }
    ]
  }

  *map(message: HyperliquidBboMessage, localTimestamp: Date): IterableIterator<BookTicker> {
    const bbo = message.data.bbo
    const bestBid = bbo[0]
    const bestAsk = bbo[1]

    const ticker: BookTicker = {
      type: 'book_ticker',
      symbol: message.data.coin.toUpperCase(),
      exchange: 'hyperliquid',
      bidPrice: bestBid ? Number(bestBid.px) : undefined,
      bidAmount: bestBid ? Number(bestBid.sz) : undefined,
      askPrice: bestAsk ? Number(bestAsk.px) : undefined,
      askAmount: bestAsk ? Number(bestAsk.sz) : undefined,
      timestamp: new Date(message.data.time),
      localTimestamp: localTimestamp
    }

    yield ticker
  }
}

class HyperliquidDerivativeTickerMapper implements Mapper<'hyperliquid', DerivativeTicker> {
  private readonly pendingTickerInfoHelper = new PendingTickerInfoHelper()

  canHandle(message: HyperliquidContextMessage) {
    return message.channel === 'activeAssetCtx'
  }

  getFilters(symbols: string[] = []) {
    symbols = getSymbols(symbols)

    return [
      {
        channel: 'activeAssetCtx',
        symbols
      }
    ]
  }

  *map(message: HyperliquidContextMessage, localTimestamp: Date): IterableIterator<DerivativeTicker> {
    const symbol = message.data.coin.toUpperCase()

    const pendingTickerInfo = this.pendingTickerInfoHelper.getPendingTickerInfo(symbol, 'hyperliquid')

    pendingTickerInfo.updateFundingRate(message.data.ctx.funding)
    pendingTickerInfo.updateMarkPrice(message.data.ctx.markPx)

    pendingTickerInfo.updateOpenInterest(message.data.ctx.openInterest)
    pendingTickerInfo.updateIndexPrice(message.data.ctx.oraclePx)

    if (pendingTickerInfo.hasChanged()) {
      pendingTickerInfo.updateTimestamp(localTimestamp)
      yield pendingTickerInfo.getSnapshot(localTimestamp)
    }
  }
}

type HyperliquidMessage<TChannel extends string, TData> = {
  channel: TChannel
  data: TData
}

type TradeSubscriptionReply = HyperliquidMessage<'subscriptionResponse', { method: string; subscription: { type: string; coin: string } }>
type HyperliquidTradeMessage = HyperliquidMessage<'trades', HyperliquidTrade[]>

type HyperliquidTrade = {
  coin: string
  side: string
  px: string
  sz: string
  hash: string
  time: number
  tid: number // Identifies a fill together with its coin and block time
}

type HyperliquidWsBookMessage = HyperliquidMessage<HyperliquidBookChannel, HyperliquidWsBook & { fast?: boolean }>

/** @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions#data-type-definitions */
type HyperliquidL2Message = HyperliquidL2SnapshotMessage | HyperliquidL2UpdateMessage

type HyperliquidL2SnapshotMessage = HyperliquidMessage<'l2', { s: HyperliquidWsBook }>
type HyperliquidL2UpdateMessage = HyperliquidMessage<'l2', { u: HyperliquidL2Diff }>

type HyperliquidWsBook = {
  coin: string
  time: number
  levels: [bids: HyperliquidWsLevel[], asks: HyperliquidWsLevel[]]
}

type HyperliquidL2Book = {
  snapshotTime: number
  bid: number[]
  ask: number[]
}

type HyperliquidL2Diff = {
  c: string
  t: number
  /** Added or changed levels. */
  l: [bids: HyperliquidL2LevelUpdate[], asks: HyperliquidL2LevelUpdate[]]
  /** Indexes of removed levels in the previous book. */
  r: [bids: number[], asks: number[]]
}

type HyperliquidL2LevelUpdate = {
  /** Price. */
  p: string
  /** Size. */
  s: string
}

type HyperliquidBookChannel = 'l2Book' | 'fastBook'

type HyperliquidBboMessage = {
  channel: 'bbo'
  data: {
    coin: string
    time: number
    bbo: [HyperliquidWsLevel, HyperliquidWsLevel]
  }
}

type HyperliquidWsLevel = {
  /** price */
  px: string
  /** size */
  sz: string
  /** number of orders */
  n: number
}

type HyperliquidContextMessage = {
  channel: 'activeAssetCtx'
  data: {
    coin: 'RENDER'
    ctx: {
      funding: '0.0000125'
      openInterest: '231067.2'
      prevDayPx: '4.8744'
      dayNtlVlm: '387891.57092'
      premium: '0.0'
      oraclePx: '4.9185'
      markPx: '4.919'
      midPx: '4.9183'
      impactPxs: ['4.9176', '4.9191']
    }
  }
}
