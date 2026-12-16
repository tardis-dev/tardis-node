import { hash } from 'node:crypto'
import { BookChange, BookTicker, Trade } from '../types.ts'
import { asPositiveNumberOrUndefined, CircularBuffer } from '../handy.ts'
import { Mapper } from './mapper.ts'
import { exchangeMappers } from './registry.ts'

export const polymarketMappers = exchangeMappers({
  polymarket: {
    trades: () => new PolymarketTradesMapper(),
    bookChanges: () => new PolymarketBookChangeMapper(),
    bookTickers: () => new PolymarketBookTickerMapper()
  }
})

type PolymarketBookChangeMapperMessage = PolymarketClobBookMessage | PolymarketClobBookMessage[] | PolymarketClobPriceChangeMessage
type TimedChange = { timestamp: string; level: PolymarketClobPriceChange }

class PolymarketBookChangeMapper implements Mapper<'polymarket', BookChange> {
  // At four UTC rollovers, changes preceded the subscription book by up to 1.8 s (111 per token).
  // Keep the preceding two-second bucket as replies can straddle the boundary.
  private _window = 0
  private _recent = new Map<string, CircularBuffer<TimedChange>>()
  private _previous = new Map<string, CircularBuffer<TimedChange>>()

  canHandle(message: PolymarketNativeMessage): message is PolymarketBookChangeMapperMessage {
    if (Array.isArray(message)) {
      return message.length > 0 && message.every(isPolymarketClobBookMessage)
    }
    return isPolymarketClobPriceChangeMessage(message) || isPolymarketClobBookMessage(message)
  }

  getFilters(symbols: string[] = []) {
    return [
      { channel: 'book' as const, symbols },
      { channel: 'price_change' as const, symbols }
    ]
  }

  *map(message: PolymarketNativeMessage, localTimestamp: Date): IterableIterator<BookChange> {
    const window = Math.floor(localTimestamp.getTime() / 2_000)
    if (window !== this._window) {
      this._previous = window === this._window + 1 ? this._recent : new Map()
      this._recent = new Map()
      this._window = window
    }

    if (Array.isArray(message)) {
      for (const book of message) {
        yield this.mapBookSnapshot(book, localTimestamp, true)
      }
      return
    }

    if (isPolymarketClobPriceChangeMessage(message)) {
      const timestamp = new Date(Number(message.timestamp))
      const changes = message.price_changes

      for (let i = 0; i < changes.length; i++) {
        const change = changes[i]
        let recent = this._recent.get(change.asset_id)
        if (!recent) {
          recent = new CircularBuffer(128)
          this._recent.set(change.asset_id, recent)
        }
        recent.append({ timestamp: message.timestamp, level: change })
        const level = this.mapLevel(change)

        yield {
          type: 'book_change',
          symbol: change.asset_id,
          exchange: 'polymarket',
          isSnapshot: false,
          bids: change.side === 'BUY' ? [level] : [],
          asks: change.side === 'SELL' ? [level] : [],
          timestamp,
          localTimestamp
        }
      }

      return
    }

    if (isPolymarketClobBookMessage(message)) {
      yield this.mapBookSnapshot(message, localTimestamp)
      return
    }
  }

  private mapBookSnapshot(book: PolymarketClobBookMessage, localTimestamp: Date, subscription = false): BookChange {
    const earlier = this._previous.get(book.asset_id)
    const recent = this._recent.get(book.asset_id)
    this._previous.delete(book.asset_id)
    this._recent.delete(book.asset_id)
    const message =
      subscription && (earlier || recent) ? alignSubscriptionBook(book, [...(earlier?.items() ?? []), ...(recent?.items() ?? [])]) : book
    return {
      type: 'book_change',
      symbol: message.asset_id,
      exchange: 'polymarket',
      isSnapshot: true,
      bids: message.bids.map(this.mapLevel.bind(this)),
      asks: message.asks.map(this.mapLevel.bind(this)),
      timestamp: new Date(Number(message.timestamp)),
      localTimestamp
    }
  }

  private mapLevel(level: Pick<PolymarketClobBookLevel, 'price' | 'size'>) {
    return {
      price: Number(level.price),
      amount: Number(level.size)
    }
  }
}

function alignSubscriptionBook(book: PolymarketClobBookMessage, updates: TimedChange[]) {
  const last = updates.at(-1)!
  if (Number(last.timestamp) <= Number(book.timestamp)) return book
  const bids = new Map(book.bids.map((level) => [level.price, level]))
  const asks = new Map(book.asks.map((level) => [level.price, level]))
  for (const { timestamp, level } of updates) {
    // The first missing change can share the snapshot millisecond. The final hash resolves that tie.
    if (Number(timestamp) < Number(book.timestamp)) continue
    const { price, size, side } = level
    const levels = side === 'BUY' ? bids : asks
    if (Number(size) === 0) levels.delete(price)
    else levels.set(price, { price, size })
  }
  const timestamp = last.timestamp
  const expectedHash = last.level.hash

  // Polymarket hashes the full book in this order. The WebSocket omits the minimum size (5 on the
  // recorded markets) and the negative-risk flag. Accept only an exact match to the final update.
  const candidate = {
    market: book.market,
    asset_id: book.asset_id,
    timestamp,
    hash: '',
    bids: [...bids.values()].sort((a, b) => Number(a.price) - Number(b.price)),
    asks: [...asks.values()].sort((a, b) => Number(b.price) - Number(a.price)),
    min_order_size: '5',
    tick_size: book.tick_size,
    neg_risk: false,
    last_trade_price: book.last_trade_price,
    version: book.version
  }
  for (const neg_risk of [false, true]) {
    candidate.neg_risk = neg_risk
    if (hash('sha1', JSON.stringify(candidate)) === expectedHash) {
      return { ...book, timestamp, hash: expectedHash, bids: candidate.bids, asks: candidate.asks }
    }
  }
  return book
}

class PolymarketTradesMapper implements Mapper<'polymarket', Trade> {
  canHandle(message: any): message is PolymarketClobLastTradePriceMessage {
    return message.event_type === 'last_trade_price'
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: 'last_trade_price' as const, symbols }]
  }

  *map(message: PolymarketClobLastTradePriceMessage, localTimestamp: Date): IterableIterator<Trade> {
    yield {
      type: 'trade',
      symbol: message.asset_id,
      exchange: 'polymarket',
      id: message.transaction_hash,
      price: Number(message.price),
      amount: Number(message.size),
      side: message.side.toLowerCase() as Lowercase<PolymarketClobTradeSide>,
      timestamp: new Date(Number(message.timestamp)),
      localTimestamp
    }
  }
}

class PolymarketBookTickerMapper implements Mapper<'polymarket', BookTicker> {
  canHandle(message: any): message is PolymarketClobBestBidAskMessage {
    return message.event_type === 'best_bid_ask'
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: 'best_bid_ask' as const, symbols }]
  }

  *map(message: PolymarketClobBestBidAskMessage, localTimestamp: Date): IterableIterator<BookTicker> {
    const bid = asPositiveNumberOrUndefined(message.best_bid)
    const ask = asPositiveNumberOrUndefined(message.best_ask)

    yield {
      type: 'book_ticker',
      symbol: message.asset_id,
      exchange: 'polymarket',
      // Polymarket CLOB prices lie strictly inside (0, 1); "0" and "1" signal an empty book side.
      bidPrice: bid !== undefined && bid < 1 ? bid : undefined,
      bidAmount: undefined,
      askPrice: ask !== undefined && ask < 1 ? ask : undefined,
      askAmount: undefined,
      timestamp: new Date(Number(message.timestamp)),
      localTimestamp
    }
  }
}

export type PolymarketNativeMessage =
  | PolymarketClobBookMessage
  | PolymarketClobBookMessage[]
  | PolymarketClobPriceChangeMessage
  | PolymarketClobLastTradePriceMessage
  | PolymarketClobBestBidAskMessage

type PolymarketClobEventType = 'book' | 'price_change' | 'last_trade_price' | 'best_bid_ask'

type PolymarketClobMessage<T extends PolymarketClobEventType = PolymarketClobEventType> = {
  event_type: T
  market: string
}

function isPolymarketClobBookMessage(message: any): message is PolymarketClobBookMessage {
  return message?.event_type === 'book'
}
type PolymarketClobBookMessage = PolymarketClobMessage<'book'> & {
  asset_id: string
  timestamp: string
  hash: string
  bids: PolymarketClobBookLevel[]
  asks: PolymarketClobBookLevel[]
  tick_size?: string
  last_trade_price?: string
  version?: string
}

type PolymarketClobBookLevel = {
  price: string
  size: string
}

function isPolymarketClobPriceChangeMessage(message: any): message is PolymarketClobPriceChangeMessage {
  return message?.event_type === 'price_change'
}
type PolymarketClobPriceChangeMessage = PolymarketClobMessage<'price_change'> & {
  timestamp: string
  price_changes: PolymarketClobPriceChange[]
}

type PolymarketClobPriceChange = {
  asset_id: string
  price: string
  size: string
  side: PolymarketClobTradeSide
  hash: string
  best_bid: string
  best_ask: string
}

type PolymarketClobLastTradePriceMessage = PolymarketClobMessage<'last_trade_price'> & {
  asset_id: string
  fee_rate_bps: string
  price: string
  side: PolymarketClobTradeSide
  size: string
  timestamp: string
  transaction_hash: string
}

type PolymarketClobTradeSide = 'BUY' | 'SELL'

type PolymarketClobBestBidAskMessage = PolymarketClobMessage<'best_bid_ask'> & {
  asset_id: string
  best_bid: string
  best_ask: string
  spread: string
  timestamp: string
}
