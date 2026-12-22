import { debug } from '../debug.ts'
import { asQuoteSideOrUndefined, CircularBuffer, resetSymbolState, upperCaseSymbols } from '../handy.ts'
import { BookChange, BookPriceLevel, BookTicker, Trade } from '../types.ts'
import { Mapper } from './mapper.ts'
import { exchangeMappers, isRealTime } from './registry.ts'

export const mexcMappers = exchangeMappers({
  mexc: {
    trades: () => new MexcTradesMapper(),
    bookChanges: (localTimestamp) => new MexcBookChangeMapper({ ignoreBookSnapshotOverlapError: isRealTime(localTimestamp) === false }),
    bookTickers: () => new MexcBookTickerMapper()
  }
})

export class MexcTradesMapper implements Mapper<'mexc', Trade> {
  private readonly channel = 'spot@public.aggre.deals.v3.api.pb@10ms'

  canHandle(message: MexcTradeMessage | MexcControlMessage) {
    return message.channel?.startsWith(`${this.channel}@`) === true && 'publicAggreDeals' in message
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: this.channel, symbols: upperCaseSymbols(symbols) } as const]
  }

  *map(message: MexcTradeMessage, localTimestamp: Date): IterableIterator<Trade> {
    for (const trade of message.publicAggreDeals.deals) {
      yield {
        type: 'trade',
        symbol: message.symbol,
        exchange: 'mexc',
        id: trade.tradeId,
        price: Number(trade.price),
        amount: Number(trade.quantity),
        side: trade.tradeType === MexcTradeType.Buy ? 'buy' : 'sell',
        timestamp: new Date(Number(trade.time)),
        localTimestamp
      }
    }
  }
}

export class MexcBookChangeMapper implements Mapper<'mexc', BookChange> {
  private readonly channel = 'spot@public.aggre.depth.v3.api.pb@10ms'
  private readonly snapshotChannel = 'spot@public.aggre.depth.snapshot.v3.api.pb@10ms'
  private readonly symbolDepthInfo = new Map<string, MexcDepthInfo>()

  reset(symbols: readonly string[] | undefined) {
    resetSymbolState(this.symbolDepthInfo, symbols)
  }

  private readonly ignoreBookSnapshotOverlapError: boolean

  constructor({ ignoreBookSnapshotOverlapError }: { ignoreBookSnapshotOverlapError: boolean }) {
    this.ignoreBookSnapshotOverlapError = ignoreBookSnapshotOverlapError
  }

  canHandle(message: MexcDepthSnapshotMessage | MexcDepthUpdateMessage) {
    return message.generated === true
      ? message.channel?.startsWith(`${this.snapshotChannel}@`) === true && 'publicAggreDepthsSnapshot' in message
      : message.channel?.startsWith(`${this.channel}@`) === true && 'publicAggreDepths' in message
  }

  getFilters(symbols: string[] = []) {
    const normalizedSymbols = upperCaseSymbols(symbols)

    return [
      { channel: this.channel, symbols: normalizedSymbols } as const,
      { channel: this.snapshotChannel, symbols: normalizedSymbols } as const
    ]
  }

  *map(message: MexcDepthSnapshotMessage | MexcDepthUpdateMessage, localTimestamp: Date): IterableIterator<BookChange> {
    const depthInfo = this.getDepthInfoFor(message.symbol)
    if (message.generated === true) {
      if (depthInfo.snapshotEmitted) {
        return
      }

      let currentBookVersion = Number(message.publicAggreDepthsSnapshot.lastUpdateId)
      const bids = message.publicAggreDepthsSnapshot.bids.map(this.mapDepthSnapshotLevel)
      const asks = message.publicAggreDepthsSnapshot.asks.map(this.mapDepthSnapshotLevel)

      for (const update of depthInfo.updates.items()) {
        const fromVersion = Number(update.publicAggreDepths.fromVersion)
        const toVersion = Number(update.publicAggreDepths.toVersion)
        if (currentBookVersion >= toVersion) {
          continue
        }

        if (!depthInfo.isContinuityValidated) {
          if (fromVersion > currentBookVersion + 1 || toVersion < currentBookVersion + 1) {
            const message = `MEXC depth snapshot has no overlap with first update, update ${JSON.stringify(update)}, currentBookVersion: ${currentBookVersion}`
            if (this.ignoreBookSnapshotOverlapError) {
              depthInfo.isContinuityValidated = true
              debug(message)
            } else {
              throw new Error(message)
            }
          } else {
            depthInfo.isContinuityValidated = true
          }
        }

        for (const bid of update.publicAggreDepths.bids ?? []) {
          this.applyLevel(bids, this.mapBookLevel(bid))
        }
        for (const ask of update.publicAggreDepths.asks ?? []) {
          this.applyLevel(asks, this.mapBookLevel(ask))
        }
        currentBookVersion = toVersion
      }

      depthInfo.updates.clear()
      depthInfo.currentBookVersion = currentBookVersion
      depthInfo.snapshotEmitted = true

      yield {
        type: 'book_change',
        symbol: message.symbol,
        exchange: 'mexc',
        isSnapshot: true,
        bids,
        asks,
        timestamp: new Date(Number(message.publicAggreDepthsSnapshot.timestamp)),
        localTimestamp
      }

      return
    }

    if (!depthInfo.snapshotEmitted) {
      depthInfo.updates.append(message)
      return
    }

    const fromVersion = Number(message.publicAggreDepths.fromVersion)
    const toVersion = Number(message.publicAggreDepths.toVersion)
    if (toVersion <= depthInfo.currentBookVersion!) {
      return
    }

    if (!depthInfo.isContinuityValidated) {
      if (fromVersion > depthInfo.currentBookVersion! + 1 || toVersion < depthInfo.currentBookVersion! + 1) {
        const errorMessage = `MEXC depth snapshot has no overlap with first update, update ${JSON.stringify(message)}, currentBookVersion: ${depthInfo.currentBookVersion}`
        if (this.ignoreBookSnapshotOverlapError) {
          depthInfo.isContinuityValidated = true
          debug(errorMessage)
        } else {
          throw new Error(errorMessage)
        }
      } else {
        depthInfo.isContinuityValidated = true
      }
    }

    depthInfo.currentBookVersion = toVersion

    yield {
      type: 'book_change',
      symbol: message.symbol,
      exchange: 'mexc',
      isSnapshot: false,
      bids: (message.publicAggreDepths.bids ?? []).map(this.mapBookLevel),
      asks: (message.publicAggreDepths.asks ?? []).map(this.mapBookLevel),
      timestamp: new Date(Number(message.sendTime)),
      localTimestamp
    }
  }

  private applyLevel(bookSide: BookPriceLevel[], levelUpdate: BookPriceLevel) {
    const existingIndex = bookSide.findIndex((level) => level.price === levelUpdate.price)
    if (levelUpdate.amount === 0) {
      if (existingIndex !== -1) {
        bookSide.splice(existingIndex, 1)
      }
      return
    }

    if (existingIndex === -1) {
      bookSide.push(levelUpdate)
    } else {
      bookSide[existingIndex] = levelUpdate
    }
  }

  private mapBookLevel(level: MexcPriceLevel) {
    return {
      price: Number(level.price),
      amount: Number(level.quantity)
    }
  }

  private mapDepthSnapshotLevel([price, quantity]: MexcDepthSnapshotLevel) {
    return {
      price: Number(price),
      amount: Number(quantity)
    }
  }

  private getDepthInfoFor(symbol: string) {
    let depthInfo = this.symbolDepthInfo.get(symbol)
    if (depthInfo === undefined) {
      depthInfo = { updates: new CircularBuffer<MexcDepthUpdateMessage>(2000) }
      this.symbolDepthInfo.set(symbol, depthInfo)
    }

    return depthInfo
  }
}

export class MexcBookTickerMapper implements Mapper<'mexc', BookTicker> {
  private readonly channel = 'spot@public.aggre.bookTicker.v3.api.pb@10ms'

  canHandle(message: MexcBookTickerMessage | MexcControlMessage) {
    return message.channel?.startsWith(`${this.channel}@`) === true && 'publicAggreBookTicker' in message
  }

  getFilters(symbols: string[] = []) {
    return [{ channel: this.channel, symbols: upperCaseSymbols(symbols) } as const]
  }

  *map(message: MexcBookTickerMessage, localTimestamp: Date): IterableIterator<BookTicker> {
    const ask = asQuoteSideOrUndefined(message.publicAggreBookTicker.askPrice, message.publicAggreBookTicker.askQuantity)
    const bid = asQuoteSideOrUndefined(message.publicAggreBookTicker.bidPrice, message.publicAggreBookTicker.bidQuantity)

    yield {
      type: 'book_ticker',
      symbol: message.symbol,
      exchange: 'mexc',
      askAmount: ask?.amount,
      askPrice: ask?.price,
      bidAmount: bid?.amount,
      bidPrice: bid?.price,
      timestamp: new Date(Number(message.sendTime)),
      localTimestamp
    }
  }
}

type MexcControlMessage = {
  channel?: undefined
  id?: number
  code?: number
  msg?: string
}

type MexcMappedChannel =
  | 'spot@public.aggre.deals.v3.api.pb@10ms'
  | 'spot@public.aggre.depth.v3.api.pb@10ms'
  | 'spot@public.aggre.depth.snapshot.v3.api.pb@10ms'
  | 'spot@public.aggre.bookTicker.v3.api.pb@10ms'
type MexcChannelWithSymbol<TChannel extends MexcMappedChannel> = `${TChannel}@${string}`

type MexcProtobufMessage<TChannel extends MexcMappedChannel> = {
  channel: MexcChannelWithSymbol<TChannel>
  symbol: string
  symbolId?: string
  createTime?: string | number
  sendTime: string | number
}

type MexcTradeMessage = MexcProtobufMessage<'spot@public.aggre.deals.v3.api.pb@10ms'> & {
  publicAggreDeals: {
    eventType: 'spot@public.aggre.deals.v3.api.pb@10ms'
    deals: MexcTrade[]
  }
}

type MexcTrade = {
  price: string
  quantity: string
  tradeType: MexcTradeType
  time: string | number
  tradeId?: string
}

enum MexcTradeType {
  Buy = 1,
  Sell = 2
}

export type MexcDepthSnapshotMessage = {
  channel: MexcChannelWithSymbol<'spot@public.aggre.depth.snapshot.v3.api.pb@10ms'>
  symbol: string
  generated: true
  publicAggreDepthsSnapshot: MexcAggreDepthsSnapshot
}

type MexcAggreDepthsSnapshot = {
  asks: MexcDepthSnapshotLevel[]
  bids: MexcDepthSnapshotLevel[]
  lastUpdateId: number
  timestamp: number
}

type MexcDepthSnapshotLevel = [string, string]

type MexcDepthUpdateMessage = MexcProtobufMessage<'spot@public.aggre.depth.v3.api.pb@10ms'> & {
  generated?: undefined
  publicAggreDepths: MexcAggreDepths
}

type MexcAggreDepths = {
  eventType: 'spot@public.aggre.depth.v3.api.pb@10ms'
  asks?: MexcPriceLevel[]
  bids?: MexcPriceLevel[]
  fromVersion: string
  toVersion: string
  lastOrderCreateTime?: string | number
}

type MexcPriceLevel = {
  price: string
  quantity: string
}

type MexcBookTickerMessage = MexcProtobufMessage<'spot@public.aggre.bookTicker.v3.api.pb@10ms'> & {
  publicAggreBookTicker: {
    bidPrice?: string
    bidQuantity?: string
    askPrice?: string
    askQuantity?: string
    version?: string
    lastOrderCreateTime?: string | number
  }
}

type MexcDepthInfo = {
  isContinuityValidated?: boolean
  currentBookVersion?: number
  snapshotEmitted?: boolean
  updates: CircularBuffer<MexcDepthUpdateMessage>
}
