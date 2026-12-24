import { NormalizedData, Disconnect, Liquidation, Trade } from './types.ts'
import { CappedSet } from './handy.ts'

export async function* filter<T extends NormalizedData | Disconnect>(messages: AsyncIterableIterator<T>, filter: (message: T) => boolean) {
  for await (const message of messages) {
    if (filter(message)) {
      yield message
    }
  }
}

export function uniqueTradesOnly<T extends NormalizedData | Disconnect>(
  {
    maxWindow,
    onDuplicateFound,
    skipStaleOlderThanSeconds
  }: {
    maxWindow: number
    skipStaleOlderThanSeconds?: number
    onDuplicateFound?: (trade: Trade) => void
  } = {
    maxWindow: 500
  }
) {
  const perSymbolQueues = {} as {
    [key: string]: CappedSet<string>
  }

  return (message: T) => {
    // pass trough any message that is not a trade
    if (message.type !== 'trade') {
      return true
    } else {
      const trade = message as unknown as Trade
      // pass trough trades that can't be uniquely identified
      // ignore index trades
      if (trade.id === undefined || trade.symbol.startsWith('.')) {
        return true
      } else {
        let alreadySeenTrades = perSymbolQueues[trade.symbol]

        if (alreadySeenTrades === undefined) {
          perSymbolQueues[trade.symbol] = new CappedSet<string>(maxWindow)
          alreadySeenTrades = perSymbolQueues[trade.symbol]
        }

        const isDuplicate = alreadySeenTrades.has(trade.id)
        const isStale =
          skipStaleOlderThanSeconds !== undefined &&
          trade.localTimestamp.valueOf() - trade.timestamp.valueOf() > skipStaleOlderThanSeconds * 1000

        if (isDuplicate || isStale) {
          if (onDuplicateFound !== undefined) {
            onDuplicateFound(trade)
          }
          // refresh duplicated key position so it's added back at the beginning of the queue
          alreadySeenTrades.remove(trade.id)
          alreadySeenTrades.add(trade.id)

          return false
        } else {
          alreadySeenTrades.add(trade.id)

          return true
        }
      }
    }
  }
}

export function uniqueLiquidationsOnly<T extends NormalizedData | Disconnect>({ maxWindow }: { maxWindow: number } = { maxWindow: 500 }) {
  const perSymbolQueues = {} as {
    [key: string]: CappedSet<string>
  }

  return (message: T) => {
    if (message.type !== 'liquidation') {
      return true
    }

    const { symbol, id, side, price, amount, timestamp } = message as unknown as Liquidation
    // pass through liquidations that can't be uniquely identified
    if (id === undefined) {
      return true
    }

    // exchanges can report one ID again with a new amount, price or time, so only an identical liquidation is a duplicate
    const key = `${id},${side},${price},${amount},${timestamp.valueOf()}`
    const alreadySeenLiquidations = (perSymbolQueues[symbol] ??= new CappedSet<string>(maxWindow))
    const isDuplicate = alreadySeenLiquidations.has(key)
    // refresh duplicated key position so it stays in the queue as long as it is being repeated
    alreadySeenLiquidations.remove(key)
    alreadySeenLiquidations.add(key)

    return isDuplicate === false
  }
}
