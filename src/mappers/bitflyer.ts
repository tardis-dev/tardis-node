import { asQuoteSideOrUndefined, parseμs, resetSymbolState, upperCaseSymbols } from '../handy.ts'
import { BookChange, BookTicker, Trade } from '../types.ts'
import { Mapper } from './mapper.ts'
import { exchangeMappers } from './registry.ts'

export const bitflyerMappers = exchangeMappers({
  bitflyer: {
    trades: () => bitflyerTradesMapper,
    bookChanges: () => new BitflyerBookChangeMapper(),
    bookTickers: () => bitflyerBookTickerMapper
  }
})

const bitflyerTradesMapper: Mapper<'bitflyer', Trade> = {
  canHandle(message: BitflyerExecutions | BitflyerBoard) {
    return message.params?.channel.startsWith('lightning_executions') === true
  },

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)

    return [
      {
        channel: 'lightning_executions',
        symbols
      }
    ]
  },

  *map(bitflyerExecutions: BitflyerExecutions, localTimestamp: Date) {
    const symbol = bitflyerExecutions.params.channel.replace('lightning_executions_', '')

    for (const execution of bitflyerExecutions.params.message) {
      const timestamp = new Date(execution.exec_date)
      timestamp.μs = parseμs(execution.exec_date)

      const trade: Trade = {
        type: 'trade',
        symbol,
        exchange: 'bitflyer',
        id: String(execution.id),
        price: execution.price,
        amount: execution.size,
        side: execution.side === 'BUY' ? 'buy' : execution.side === 'SELL' ? 'sell' : 'unknown',
        timestamp,
        localTimestamp: localTimestamp
      }

      yield trade
    }
  }
}

const mapBookLevel = ({ price, size }: BitflyerBookLevel) => {
  return { price, amount: size }
}

class BitflyerBookChangeMapper implements Mapper<'bitflyer', BookChange> {
  private readonly _symbolsWithSnapshot = new Set<string>()

  reset(symbols: readonly string[] | undefined) {
    resetSymbolState(this._symbolsWithSnapshot, symbols)
  }

  canHandle(message: BitflyerExecutions | BitflyerBoard) {
    return message.params?.channel.startsWith('lightning_board') === true
  }

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)

    return [
      {
        channel: 'lightning_board_snapshot',
        symbols
      } as const,
      {
        channel: 'lightning_board',
        symbols
      } as const
    ]
  }

  *map(bitflyerBoard: BitflyerBoard, localTimestamp: Date): IterableIterator<BookChange> {
    const channel = bitflyerBoard.params.channel
    const isSnapshot = channel.startsWith('lightning_board_snapshot_')
    const symbol = isSnapshot ? channel.replace('lightning_board_snapshot_', '') : channel.replace('lightning_board_', '')

    if (isSnapshot) {
      this._symbolsWithSnapshot.add(symbol)
    } else if (!this._symbolsWithSnapshot.has(symbol)) {
      return
    }

    yield {
      type: 'book_change',
      symbol,
      exchange: 'bitflyer',
      isSnapshot,
      bids: bitflyerBoard.params.message.bids.map(mapBookLevel),
      asks: bitflyerBoard.params.message.asks.map(mapBookLevel),
      timestamp: localTimestamp,
      localTimestamp
    }
  }
}

const bitflyerBookTickerMapper: Mapper<'bitflyer', BookTicker> = {
  canHandle(message: BitflyerTicker) {
    return message.params?.channel.startsWith('lightning_ticker') === true
  },

  getFilters(symbols: string[] = []) {
    symbols = upperCaseSymbols(symbols)

    return [
      {
        channel: 'lightning_ticker',
        symbols
      }
    ]
  },

  *map(bitflyerTickerMessage: BitflyerTicker, localTimestamp: Date) {
    const symbol = bitflyerTickerMessage.params.channel.replace('lightning_ticker_', '')
    const bitflyerTicker = bitflyerTickerMessage.params.message
    const timestamp = new Date(bitflyerTicker.timestamp)
    timestamp.μs = parseμs(bitflyerTicker.timestamp)

    // A side with no orders is sent as price 0 and size 0
    const ask = asQuoteSideOrUndefined(bitflyerTicker.best_ask, bitflyerTicker.best_ask_size)
    const bid = asQuoteSideOrUndefined(bitflyerTicker.best_bid, bitflyerTicker.best_bid_size)

    const ticker: BookTicker = {
      type: 'book_ticker',
      symbol,
      exchange: 'bitflyer',

      askAmount: ask?.amount,
      askPrice: ask?.price,

      bidPrice: bid?.price,
      bidAmount: bid?.amount,
      timestamp,
      localTimestamp: localTimestamp
    }

    yield ticker
  }
}

type BitflyerExecutions = {
  method: 'channelMessage'
  params: {
    channel: string
    message: {
      id: number
      side: 'SELL' | 'BUY'
      price: number
      size: number
      exec_date: string
    }[]
  }
}

type BitflyerBookLevel = {
  price: number
  size: number
}

type BitflyerBoard = {
  method: 'channelMessage'
  params: {
    channel: string
    message: {
      bids: BitflyerBookLevel[]
      asks: BitflyerBookLevel[]
    }
  }
}

type BitflyerTicker = {
  method: 'channelMessage'
  params: {
    channel: 'lightning_ticker_ETH_JPY'
    message: {
      product_code: 'ETH_JPY'
      state: 'RUNNING'
      timestamp: '2021-09-01T00:00:00.2115808Z'
      tick_id: 2830807
      best_bid: 376592.0
      best_ask: 376676.0
      best_bid_size: 0.01
      best_ask_size: 0.4
      total_bid_depth: 5234.4333389
      total_ask_depth: 1511.52678
      market_bid_size: 0.0
      market_ask_size: 0.0
      ltp: 376789.0
      volume: 37853.5120461
      volume_by_product: 37853.5120461
    }
  }
}
