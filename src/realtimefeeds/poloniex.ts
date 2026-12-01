import { Filter } from '../types.ts'
import { RealTimeFeedBase, Sequence } from './realtimefeed.ts'

export class PoloniexRealTimeFeed extends RealTimeFeedBase {
  protected readonly wssURL = 'wss://ws.poloniex.com/ws/public'
  private readonly _pendingSnapshotIds = new Map<string, number>()

  protected getSequence(message: any): Sequence | undefined {
    const { channel, action, data } = message
    if (channel === 'book_lv2' && (action === 'snapshot' || action === 'update')) {
      const { symbol, id, lastId } = data[0]
      if (action === 'snapshot') {
        this._pendingSnapshotIds.set(symbol, id)
        return { key: symbol, sequence: id, previousSequence: undefined }
      }

      const snapshotId = this._pendingSnapshotIds.get(symbol)
      if (snapshotId !== undefined) {
        if (id <= snapshotId) {
          return undefined
        }

        this._pendingSnapshotIds.delete(symbol)
        if (lastId <= snapshotId) {
          return { key: symbol, sequence: id, previousSequence: snapshotId }
        }
      }

      return { key: symbol, sequence: id, previousSequence: lastId }
    }
    return undefined
  }

  protected mapToSubscribeMessages(filters: Filter<string>[]) {
    this._pendingSnapshotIds.clear()
    return filters.flatMap((filter) => {
      if (!filter.symbols || filter.symbols.length === 0) {
        throw new Error('PoloniexRealTimeFeed requires explicitly specified symbols when subscribing to live feed')
      }

      return {
        event: 'subscribe',
        channel: [filter.channel],
        symbols: filter.symbols
      }
    })
  }

  protected sendCustomPing = () => {
    this.send({
      event: 'ping'
    })
  }

  protected messageIsHeartbeat(msg: any) {
    return msg.event === 'pong'
  }

  protected messageIsError(message: any): boolean {
    return message.event === 'error'
  }
}
