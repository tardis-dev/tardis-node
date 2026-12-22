import { optimizeFilters, wait } from '../handy.ts'
import type { Filter } from '../types.ts'
import { MultiConnectionRealTimeFeedBase, RealTimeFeedBase, type Sequence } from './realtimefeed.ts'

const channelsWithoutSymbols = new Set(['product_updates', 'system_status', 'announcements'])
const productCategories = new Set(['all', 'call_options', 'put_options', 'move_options', 'spot', 'futures', 'perpetual_futures'])

abstract class DeltaRealTimeFeedBase extends MultiConnectionRealTimeFeedBase {
  protected abstract readonly wssURL: string

  protected *_getRealTimeFeeds(
    exchange: string,
    filters: Filter<string>[],
    timeoutIntervalMS?: number,
    onError?: (error: Error) => void,
    validateSequence?: boolean
  ) {
    const marketFilters: Filter<string>[] = []
    const depthFilters: Filter<string>[] = []

    for (const filter of optimizeFilters(filters)) {
      if (!channelsWithoutSymbols.has(filter.channel) && !filter.symbols?.length) {
        throw new Error(`${exchange} real-time feed requires explicitly specified symbols for market data channels`)
      }
      if (filter.channel === 'ob_updates') {
        for (const symbol of filter.symbols!) {
          if (productCategories.has(symbol.toLowerCase()) || /^[A-Z]+-\d{6}$/i.test(symbol)) {
            throw new Error(`${exchange} ob_updates requires individual instrument symbols`)
          }
        }
        depthFilters.push(filter)
      } else {
        marketFilters.push(filter)
      }
    }

    const feeds: DeltaSingleConnectionRealTimeFeed[] = [
      marketFilters.length
        ? new DeltaSingleConnectionRealTimeFeed(this.wssURL, exchange, marketFilters, timeoutIntervalMS, onError, validateSequence)
        : undefined,
      depthFilters.length
        ? new DeltaSingleConnectionRealTimeFeed(this.wssURL, exchange, depthFilters, timeoutIntervalMS, onError, validateSequence)
        : undefined
    ].filter((feed) => feed !== undefined)

    yield* feeds
  }
}

export class DeltaRealTimeFeed extends DeltaRealTimeFeedBase {
  protected readonly wssURL = 'wss://public-socket.delta.exchange'
}

export class DeltaIndiaRealTimeFeed extends DeltaRealTimeFeedBase {
  protected readonly wssURL = 'wss://public-socket.india.delta.exchange'
}

export class DeltaSingleConnectionRealTimeFeed extends RealTimeFeedBase {
  private readonly receivedSnapshots = new Set<string>()
  private readonly pendingSnapshots = new Set<string>()
  private retrySnapshotsAt = 0

  constructor(
    protected readonly wssURL: string,
    exchange: string,
    filters: Filter<string>[],
    timeoutIntervalMS: number | undefined,
    onError?: (error: Error) => void,
    validateSequence?: boolean
  ) {
    super(exchange, filters, timeoutIntervalMS, onError, validateSequence)
  }

  protected mapToSubscribeMessages(filters: Filter<string>[]) {
    this.receivedSnapshots.clear()
    this.pendingSnapshots.clear()
    this.retrySnapshotsAt = Date.now() + 5000

    const channels = filters.map((filter) => {
      if (channelsWithoutSymbols.has(filter.channel)) {
        return { name: filter.channel }
      }
      const symbols = [
        ...new Set(
          filter.symbols!.map((symbol) => {
            if (productCategories.has(symbol)) {
              return symbol
            }
            const id = symbol.toUpperCase()
            if (filter.channel === 'mark_price') {
              return id.startsWith('MARK:') ? id : `MARK:${id}`
            }
            return id
          })
        )
      ]
      if (filter.channel === 'ob_updates') {
        for (const symbol of symbols) {
          this.pendingSnapshots.add(symbol)
        }
      }
      return { name: filter.channel, symbols }
    })
    return [{ type: 'subscribe', payload: { channels } }, { type: 'enable_heartbeat' }]
  }

  protected messageIsError(message: any): boolean {
    return (
      message.type === 'error' ||
      message.error != null ||
      (message.type === 'subscriptions' && message.channels.some((channel: { error?: unknown }) => channel.error != null)) ||
      (message.type === 'ob_updates' &&
        message.action === 'error' &&
        message.msg !== 'Snapshot load failed. Verify if product is live and resubscribe after a few secs.')
    )
  }

  protected getSequence(message: any): Sequence | undefined {
    if (message.type === 'ob_updates') {
      if (message.action === 'snapshot') {
        return { key: message.sy, sequence: message.seq, previousSequence: undefined }
      }
      if (message.action === 'update' && this.receivedSnapshots.has(message.sy)) {
        return { key: message.sy, sequence: message.seq, previousSequence: message.seq - 1 }
      }
    }

    return undefined
  }

  protected override onMessage(message: any) {
    if (message.type !== 'ob_updates') {
      return
    }
    if (message.action === 'error') {
      const symbol = message.symbol
      this.receivedSnapshots.delete(symbol)
      this.pendingSnapshots.add(symbol)
    } else if (message.action === 'snapshot') {
      this.receivedSnapshots.add(message.sy)
      this.pendingSnapshots.delete(message.sy)
    }
  }

  protected override async provideManualSnapshots(filters: Filter<string>[], shouldCancel: () => boolean) {
    if (!filters.some((filter) => filter.channel === 'ob_updates')) {
      return
    }
    // Native snapshots can be missing without an error; retry only those symbols on the same connection.
    while (!shouldCancel()) {
      if (this.pendingSnapshots.size && Date.now() >= this.retrySnapshotsAt) {
        const channels = [{ name: 'ob_updates', symbols: [...this.pendingSnapshots] }]
        this.send({ type: 'unsubscribe', payload: { channels } })
        this.send({ type: 'subscribe', payload: { channels } })
        this.retrySnapshotsAt = Date.now() + 5000
      }
      await wait(1000)
    }
  }

  protected override sendCustomPing = () => this.send({ type: 'ping' })

  protected override messageIsHeartbeat(message: any) {
    return message.type === 'pong' || message.type === 'heartbeat'
  }
}
