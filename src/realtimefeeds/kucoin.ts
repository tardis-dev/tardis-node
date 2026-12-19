import { getRandomString, getJSON, postJSON, wait } from '../handy.ts'
import { Filter } from '../types.ts'
import type { Sequence } from './realtimefeed.ts'
import { KucoinFeedBase } from './kucoinbase.ts'

export class KucoinRealTimeFeed extends KucoinFeedBase {
  protected wssURL = ''
  private _httpURL = 'https://api.kucoin.com/api'

  protected async getWebSocketUrl() {
    const { data: body } = await postJSON<any>(`${this._httpURL}/v1/bullet-public`, { retry: 3, timeout: 10000 })

    return `${body.data.instanceServers[0].endpoint}?token=${body.data.token}&connectId=${getRandomString()}`
  }

  protected mapToSubscribeMessages(filters: Filter<string>[]): any[] {
    this.trackSnapshots(filters, 'market/level2')
    return filters
      .filter((f) => f.channel !== 'market/level2Snapshot')
      .map((filter) => {
        if (!filter.symbols || filter.symbols.length === 0) {
          throw new Error('KucoinRealTimeFeed requires explicitly specified symbols when subscribing to live feed')
        }

        return {
          id: getRandomString(),
          type: 'subscribe',
          topic: `/${filter.channel}:${filter.symbols.join(',')}`,
          privateChannel: false,
          response: true
        }
      })
  }

  protected async provideManualSnapshots(filters: Filter<string>[], shouldCancel: () => boolean) {
    const depthSnapshotFilter = filters.find((f) => f.channel === 'market/level2Snapshot')
    if (!depthSnapshotFilter) {
      return
    }

    await wait(100)
    await this.provideAlignedSnapshots(
      depthSnapshotFilter.symbols!,
      11,
      (attempt) => 250 * attempt,
      shouldCancel,
      async (symbol) => {
        const { data } = await getJSON<any>(`${this._httpURL}/v1/market/orderbook/level2_100?symbol=${symbol}`, { timeout: 10000 })

        return {
          type: 'message',
          generated: true,
          topic: `/market/level2Snapshot:${symbol}`,
          subject: 'trade.l2Snapshot',
          ...data
        }
      }
    )
  }

  protected messageIsError(message: any): boolean {
    return message.type === 'error'
  }

  protected getSequence(message: any): Sequence | undefined {
    if (message.subject === 'trade.l2update') {
      return {
        key: message.data.symbol,
        sequence: message.data.sequenceEnd,
        previousSequence: message.data.sequenceStart - 1
      }
    }
    return undefined
  }

  protected sendCustomPing = () => {
    this.send({
      id: new Date().valueOf().toString(),
      type: 'ping'
    })
  }

  protected messageIsHeartbeat(msg: any) {
    return msg.type === 'pong'
  }
}
