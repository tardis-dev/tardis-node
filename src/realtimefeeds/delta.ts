import { Filter } from '../types.ts'
import { MultiConnectionRealTimeFeedBase, RealTimeFeedBase, type Sequence } from './realtimefeed.ts'

abstract class RealTimeFeed extends MultiConnectionRealTimeFeedBase {
  protected abstract readonly wssURL: string

  protected *_getRealTimeFeeds(
    exchange: string,
    filters: Filter<string>[],
    timeoutIntervalMS?: number,
    onError?: (error: Error) => void,
    validateSequence?: boolean
  ) {
    // Delta closes a connection that has order books and all other channels of every Delta India instrument.
    const bookFilters = filters.filter((filter) => filter.channel === 'ob_updates')
    const otherFilters = filters.filter((filter) => filter.channel !== 'ob_updates')

    for (const connectionFilters of [bookFilters, otherFilters]) {
      if (connectionFilters.length > 0) {
        yield new DeltaSingleConnectionRealTimeFeed(this.wssURL, exchange, connectionFilters, timeoutIntervalMS, onError, validateSequence)
      }
    }
  }
}

class DeltaSingleConnectionRealTimeFeed extends RealTimeFeedBase {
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
    return filters.map((filter) => {
      if (filter.channel === 'product_updates' || filter.channel === 'announcements' || filter.channel === 'system_status') {
        return { type: 'subscribe', payload: { channels: [{ name: filter.channel }] } }
      }

      if (!filter.symbols?.length) {
        throw new Error('DeltaRealTimeFeed requires explicitly specified symbols when subscribing to live feed')
      }

      return {
        type: 'subscribe',
        payload: {
          channels: [
            {
              name: filter.channel,
              symbols:
                filter.channel === 'mark_price' ? filter.symbols.map((s) => (s.startsWith('MARK:') ? s : `MARK:${s}`)) : filter.symbols
            }
          ]
        }
      }
    })
  }

  protected getSequence(message: any): Sequence | undefined {
    if (message.type === 'ob_updates') {
      return { key: message.sy, sequence: message.seq, previousSequence: message.action === 'update' ? message.seq - 1 : undefined }
    }

    return undefined
  }

  protected messageIsError(message: any): boolean {
    return (
      message.type === 'error' ||
      message.action === 'error' ||
      (message.type === 'subscriptions' && message.channels.some((channel: any) => channel.error !== undefined))
    )
  }

  protected sendCustomPing = () => {
    this.send({ type: 'ping' })
  }

  protected messageIsHeartbeat(message: any) {
    return message.type === 'pong'
  }
}

export class DeltaRealTimeFeed extends RealTimeFeed {
  protected readonly wssURL = 'wss://public-socket.delta.exchange'
}

export class DeltaIndiaRealTimeFeed extends RealTimeFeed {
  protected readonly wssURL = 'wss://public-socket.india.delta.exchange'
}
