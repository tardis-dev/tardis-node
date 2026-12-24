import { NormalizedData, Disconnect, Liquidation, Trade } from './types.ts'
import { CappedSet } from './handy.ts'

export async function* filter<T extends NormalizedData | Disconnect>(messages: AsyncIterableIterator<T>, filter: (message: T) => boolean) {
  for await (const message of messages) {
    if (filter(message)) {
      yield message
    }
  }
}

export function uniqueTradesOnly<T extends NormalizedData | Disconnect>({
  maxWindow = 500,
  onDuplicateFound,
  skipStaleOlderThanSeconds
}: {
  maxWindow?: number
  skipStaleOlderThanSeconds?: number
  onDuplicateFound?: (trade: Trade) => void
} = {}) {
  const isRepeated = createRepeatCheck(maxWindow)

  return (message: T) => {
    // pass through any message that is not a trade
    if (message.type !== 'trade') {
      return true
    }

    const trade = message as Trade
    // pass through trades that can't be uniquely identified
    // ignore index trades
    if (trade.id === undefined || trade.symbol.startsWith('.')) {
      return true
    }

    // Gemini and Crypto.com give one ID to several fills of an order, so trades that share only the ID are not duplicates
    const isDuplicate = isRepeated(trade, `${trade.id},${trade.side},${trade.price},${trade.amount}`)
    const isStale =
      skipStaleOlderThanSeconds !== undefined &&
      trade.localTimestamp.valueOf() - trade.timestamp.valueOf() > skipStaleOlderThanSeconds * 1000

    if (isDuplicate || isStale) {
      onDuplicateFound?.(trade)
      return false
    }

    return true
  }
}

export function uniqueLiquidationsOnly<T extends NormalizedData | Disconnect>({ maxWindow = 500 }: { maxWindow?: number } = {}) {
  const isRepeated = createRepeatCheck(maxWindow)

  return (message: T) => {
    // pass through any message that is not a liquidation
    if (message.type !== 'liquidation') {
      return true
    }

    const liquidation = message as Liquidation
    // without an ID, separate liquidations can look the same: Binance sends equal orders within a millisecond
    if (liquidation.id === undefined) {
      return true
    }

    // Bitfinex reports a position again under the same ID, so all fields have to match
    const { id, side, price, amount, timestamp } = liquidation
    return isRepeated(liquidation, `${id},${side},${price},${amount},${timestamp.valueOf()},${timestamp.μs}`) === false
  }
}

function createRepeatCheck(maxWindow: number) {
  // combined messages of several exchanges can share symbols and IDs
  const queues = new Map<string, CappedSet<string>>()

  return ({ exchange, symbol }: Trade | Liquidation, key: string) => {
    const queueKey = `${exchange},${symbol}`
    let queue = queues.get(queueKey)
    if (queue === undefined) {
      queue = new CappedSet<string>(maxWindow)
      queues.set(queueKey, queue)
    }

    const isRepeated = queue.has(key)
    if (isRepeated) {
      // refresh the key position so it stays in the queue as long as it is being repeated
      queue.remove(key)
    }
    queue.add(key)

    return isRepeated
  }
}
