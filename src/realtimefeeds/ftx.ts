import { Writable } from 'stream'

import { Filter } from '../types.ts'
import { RealTimeFeedBase, PoolingClientBase, MultiConnectionRealTimeFeedBase } from './realtimefeed.ts'
import { batch, getJSON } from '../handy.ts'

abstract class FTXRealTimeFeedBase extends MultiConnectionRealTimeFeedBase {
  protected abstract wssURL: string
  protected abstract httpURL: string;

  protected *_getRealTimeFeeds(
    exchange: string,
    filters: Filter<string>[],
    timeoutIntervalMS?: number,
    onError?: (error: Error) => void,
    validateSequence?: boolean
  ) {
    const wsFilters = filters.filter((f) => f.channel !== 'instrument')

    if (wsFilters.length > 0) {
      yield new FtxSingleConnectionRealTimeFeed(exchange, wsFilters, this.wssURL, timeoutIntervalMS, onError, validateSequence)
    }

    const instrumentInfoFilters = filters.filter((f) => f.channel === 'instrument')
    if (instrumentInfoFilters.length > 0) {
      const instruments = instrumentInfoFilters.flatMap((s) => s.symbols ?? [])

      yield new FTXInstrumentInfoClient(exchange, this.httpURL, instruments, onError)
    }
  }
}

class FtxSingleConnectionRealTimeFeed extends RealTimeFeedBase {
  constructor(
    exchange: string,
    filters: Filter<string>[],
    protected wssURL: string,
    timeoutIntervalMS: number | undefined,
    onError?: (error: Error) => void,
    validateSequence?: boolean
  ) {
    super(exchange, filters, timeoutIntervalMS, onError, validateSequence)
  }

  protected mapToSubscribeMessages(filters: Filter<string>[]): any[] {
    return filters
      .map((filter) => {
        if (!filter.symbols || filter.symbols.length === 0) {
          throw new Error('FtxRealTimeFeed requires explicitly specified symbols when subscribing to live feed')
        }

        return filter.symbols.map((symbol) => {
          return {
            op: 'subscribe',
            channel: filter.channel,
            market: symbol
          }
        })
      })
      .flatMap((c) => c)
  }

  protected messageIsError(message: any): boolean {
    return message.type === 'error'
  }

  protected isIgnoredError(message: any) {
    // ignore market not found errors
    return message.code == 404
  }

  protected sendCustomPing = () => {
    this.send({ op: 'ping' })
  }

  protected messageIsHeartbeat(msg: any) {
    return msg.type === 'pong'
  }
}

class FTXInstrumentInfoClient extends PoolingClientBase {
  constructor(
    exchange: string,
    private readonly _httpURL: string,
    private readonly _instruments: string[],
    onError?: (error: Error) => void
  ) {
    super(exchange, 5, onError)
  }

  protected async poolDataToStream(outputStream: Writable) {
    if (this._instruments.length === 0) {
      throw new Error('FTXRealTimeFeed requires explicitly specified symbols when subscribing to live feed')
    }

    for (const instruments of batch(this._instruments, 10)) {
      await Promise.allSettled(
        instruments.map(async (instrument) => {
          if (outputStream.destroyed) {
            return
          }

          try {
            const responses = await Promise.all([
              getJSON<any>(`${this._httpURL}/futures/${instrument}/stats`, { timeout: 10000 }),
              getJSON<any>(`${this._httpURL}/futures/${instrument}`, { timeout: 10000 })
            ])

            if (responses.some((response) => response.data.success === false)) {
              return
            }

            const instrumentMessage = {
              channel: 'instrument',
              generated: true,
              market: instrument,
              type: 'update',
              data: {
                stats: responses[0].data.result,
                info: responses[1].data.result
              }
            }

            if (outputStream.writable) {
              outputStream.write(instrumentMessage)
            }
          } catch (err) {
            if (this.onError !== undefined) {
              this.onError(err as any)
            }
          }
        })
      )
    }
  }
}

export class FtxRealTimeFeed extends FTXRealTimeFeedBase {
  protected wssURL = 'wss://ftx.com/ws'
  protected httpURL = 'https://ftx.com/api'
}

export class FtxUSRealTimeFeed extends FTXRealTimeFeedBase {
  protected wssURL = 'wss://ftx.us/ws/'
  protected httpURL = 'https://ftx.us/api'
}
