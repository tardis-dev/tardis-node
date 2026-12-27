import { debug } from './debug.ts'
import { restartScopedStreams, type DisconnectMarker } from './disconnectmarker.ts'
import { abortableWait, createNormalizedSymbolFilter, getFilters, getRetryDelay, toNormalizedSymbols } from './handy.ts'
import { Mapper, MapperFactory } from './mappers/index.ts'
import { createManagedRealTimeIterator, type ManagedRealTimeIterator } from './realtimeiterator.ts'
import { createRealTimeFeed, getRealTimeFeedFactory } from './realtimefeeds/index.ts'
import { Disconnect, Exchange, Filter, FilterForExchange } from './types.ts'

type MapperOutput<T> = T extends MapperFactory<any, infer U> ? U : never
type StreamNormalizedMessage<U extends readonly MapperFactory<any, any>[], Z extends boolean> = Z extends true
  ? MapperOutput<U[number]> | Disconnect
  : MapperOutput<U[number]>

type StreamState = {
  activeIterator?: AsyncIterator<any>
}

type NormalizedStreamState = {
  closeController: AbortController
  activeIterator?: ManagedRealTimeIterator<any>
}

async function* _stream<T extends Exchange, U extends boolean = false>(
  {
    exchange,
    filters,
    timeoutIntervalMS = 10000,
    validateSequence = true,
    withDisconnects = undefined,
    onError = undefined
  }: StreamOptions<T, U>,
  state: StreamState
): AsyncIterableIterator<U extends true ? { localTimestamp: Date; message: any } | undefined : { localTimestamp: Date; message: any }> {
  validateStreamOptions(filters)

  const realTimeFeed = createRealTimeFeed(exchange, filters, timeoutIntervalMS, onError, validateSequence)
  const messages = realTimeFeed[Symbol.asyncIterator]()
  state.activeIterator = messages

  try {
    while (true) {
      const result = await messages.next()
      if (result.done) {
        return
      }

      const message = result.value
      if (message.__disconnect__ === true) {
        // A scope names the channels and symbols of the one connection that dropped. Report it like a marker in raw replay.
        if (withDisconnects) {
          const marker: DisconnectMarker = { tardisType: 'disconnect', scope: message.scope }
          yield (message.scope === undefined ? undefined : { localTimestamp: new Date(), message: marker }) as any
        }
      } else {
        yield {
          localTimestamp: new Date(),
          message
        } as any
      }
    }
  } finally {
    if (state.activeIterator === messages) {
      state.activeIterator = undefined
      await messages.return?.()
    }
  }
}

export function stream<T extends Exchange, U extends boolean = false>({
  exchange,
  filters,
  timeoutIntervalMS = 10000,
  validateSequence = true,
  withDisconnects = undefined,
  onError = undefined
}: StreamOptions<T, U>): AsyncIterableIterator<
  U extends true ? { localTimestamp: Date; message: any } | undefined : { localTimestamp: Date; message: any }
> {
  const state: StreamState = {}
  const iterator = _stream({ exchange, filters, timeoutIntervalMS, validateSequence, withDisconnects, onError }, state)

  return createManagedRealTimeIterator(iterator, () => {
    const activeIterator = state.activeIterator
    state.activeIterator = undefined
    return activeIterator?.return?.()
  })
}

async function* _streamNormalized<T extends Exchange, U extends MapperFactory<T, any>[], Z extends boolean = false>(
  {
    exchange,
    symbols,
    timeoutIntervalMS = 10000,
    validateSequence = true,
    withDisconnectMessages = undefined,
    onError = undefined
  }: StreamNormalizedOptions<T, Z>,
  state: NormalizedStreamState,
  ...normalizers: U
): AsyncIterableIterator<StreamNormalizedMessage<U, Z>> {
  getRealTimeFeedFactory(exchange)
  const disconnectSymbols = symbols && toNormalizedSymbols(exchange, symbols)
  let retries = 0

  while (state.closeController.signal.aborted === false) {
    try {
      const createMappers = (localTimestamp: Date) =>
        normalizers.map((m) => (m.getLatest === undefined ? m(exchange, localTimestamp) : m.getLatest(exchange)))
      let mappers: Mapper<any, any>[] | undefined = createMappers(new Date())
      if (mappers.length === 0) {
        throw new Error(`Can't normalize data without any normalizers provided`)
      }
      const filters = getFilters(mappers, symbols)

      const messages = stream({
        exchange,
        filters,
        timeoutIntervalMS,
        validateSequence,
        withDisconnects: true,
        onError
      }) as ManagedRealTimeIterator<any>
      state.activeIterator = messages

      // filter normalized messages by symbol as some exchanges do not offer subscribing to specific symbols for some of the channels
      // for example Phemex market24h channel

      const filter = createNormalizedSymbolFilter(symbols, filters)
      let previousLocalTimestamp = new Date()

      for await (const messageWithTimestamp of messages) {
        if (messageWithTimestamp === undefined) {
          // The entire feed restarted, so the next message gets new mappers with clean state.
          mappers = undefined

          if (withDisconnectMessages) {
            const disconnect: Disconnect = {
              type: 'disconnect',
              exchange,
              localTimestamp: previousLocalTimestamp,
              symbols: disconnectSymbols
            }
            yield disconnect as any
          }
          continue
        }

        const { localTimestamp, message } = messageWithTimestamp
        mappers ??= createMappers(localTimestamp)
        previousLocalTimestamp = localTimestamp

        if (message.tardisType === 'disconnect') {
          for (const restart of restartScopedStreams(exchange, symbols, mappers, normalizers, message.scope)) {
            // A disconnect without a data type would incorrectly signal a full restart.
            if (withDisconnectMessages && restart.dataType !== undefined) {
              const disconnect: Disconnect = { type: 'disconnect', exchange, localTimestamp, ...restart }
              yield disconnect as any
            }
          }
          continue
        }

        for (const mapper of mappers) {
          if (!mapper.canHandle(message)) {
            continue
          }

          for (const normalizedMessage of mapper.map(message, localTimestamp) ?? []) {
            if (filter === undefined || filter(normalizedMessage.symbol)) {
              retries = 0
              yield normalizedMessage
            }
          }
        }
      }
    } catch (error: any) {
      if (state.closeController.signal.aborted) {
        return
      }

      if (onError !== undefined) {
        onError(error)
      }
      retries++
      const retryDelay = getRetryDelay(error instanceof Error ? error : new Error(String(error)), retries)
      debug('%s normalize messages error: %o, retrying with new connection in %dms...', exchange, error, retryDelay)
      if (withDisconnectMessages) {
        // yield it as disconnect as well if flag is set
        const disconnect: Disconnect = {
          type: 'disconnect',
          exchange,
          localTimestamp: new Date(),
          symbols: disconnectSymbols
        }

        yield disconnect as any
      }

      await abortableWait(retryDelay, state.closeController.signal)
    }
  }
}

function validateStreamOptions(filters: Filter<string>[]) {
  if (!filters) {
    throw new Error(`Invalid "filters" argument. Please provide filters array`)
  }

  for (let i = 0; i < filters.length; i++) {
    const filter = filters[i]

    if (filter.symbols && Array.isArray(filter.symbols) === false) {
      throw new Error(`Invalid "filters[].symbols" argument: ${filter.symbols}. Please provide array of symbol strings`)
    }
  }
}

export type StreamOptions<T extends Exchange, U extends boolean = false> = {
  exchange: T
  filters: FilterForExchange[T][]
  timeoutIntervalMS?: number
  validateSequence?: boolean
  withDisconnects?: U
  onError?: (error: Error) => void
}

export type StreamNormalizedOptions<T extends Exchange, U extends boolean = false> = {
  exchange: T
  symbols?: string[]
  timeoutIntervalMS?: number
  validateSequence?: boolean
  withDisconnectMessages?: U
  onError?: (error: Error) => void
}

export function streamNormalized<T extends Exchange, U extends MapperFactory<T, any>[], Z extends boolean = false>(
  {
    exchange,
    symbols,
    timeoutIntervalMS = 10000,
    validateSequence = true,
    withDisconnectMessages = undefined,
    onError = undefined
  }: StreamNormalizedOptions<T, Z>,
  ...normalizers: U
): AsyncIterableIterator<StreamNormalizedMessage<U, Z>> {
  const state: NormalizedStreamState = { closeController: new AbortController() }
  const iterator = _streamNormalized(
    { exchange, symbols, timeoutIntervalMS, validateSequence, withDisconnectMessages, onError },
    state,
    ...normalizers
  )

  return createManagedRealTimeIterator(iterator, () => {
    state.closeController.abort()
    const activeIterator = state.activeIterator
    state.activeIterator = undefined
    return activeIterator?.return?.()
  })
}
