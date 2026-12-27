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
      const mappers = createMappers(new Date())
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

      const normalizedMessages = normalizeMessages(
        exchange,
        symbols,
        messages,
        mappers,
        normalizers,
        createMappers,
        withDisconnectMessages,
        filter,
        new Date()
      )

      for await (const message of normalizedMessages) {
        retries = 0
        yield message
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

async function* normalizeMessages(
  exchange: Exchange,
  symbols: string[] | undefined,
  messages: AsyncIterableIterator<{ localTimestamp: Date; message: any } | undefined>,
  mappers: Mapper<any, any>[],
  normalizers: MapperFactory<any, any>[],
  createMappers: (localTimestamp: Date) => Mapper<any, any>[],
  withDisconnectMessages: boolean | undefined,
  filter: ((symbol: string) => boolean) | undefined,
  currentTimestamp: Date
) {
  let previousLocalTimestamp = currentTimestamp
  let mappersForExchange: Mapper<any, any>[] | undefined = mappers
  if (mappersForExchange.length === 0) {
    throw new Error(`Can't normalize data without any normalizers provided`)
  }

  for await (const messageWithTimestamp of messages) {
    if (messageWithTimestamp === undefined) {
      // we received undefined meaning Websocket disconnection
      // lets create new mappers with clean state for 'new connection'
      mappersForExchange = undefined

      // if flag withDisconnectMessages is set, yield disconnect message
      if (withDisconnectMessages === true) {
        const disconnect: Disconnect = {
          type: 'disconnect',
          exchange,
          localTimestamp: previousLocalTimestamp,
          symbols: symbols && toNormalizedSymbols(exchange, symbols)
        }
        yield disconnect as any
      }

      continue
    }

    const { localTimestamp, message } = messageWithTimestamp
    mappersForExchange ??= createMappers(localTimestamp)
    previousLocalTimestamp = localTimestamp

    if (message.tardisType === 'disconnect') {
      for (const restart of restartScopedStreams(exchange, symbols, mappersForExchange, normalizers, message.scope)) {
        // A disconnect without a data type would incorrectly signal a full restart.
        if (withDisconnectMessages === true && restart.dataType !== undefined) {
          yield { type: 'disconnect', exchange, localTimestamp, ...restart } satisfies Disconnect
        }
      }
      continue
    }

    for (const mapper of mappersForExchange) {
      if (mapper.canHandle(message)) {
        const mappedMessages = mapper.map(message, localTimestamp)
        if (!mappedMessages) {
          continue
        }

        for (const normalizedMessage of mappedMessages) {
          if (filter === undefined || filter(normalizedMessage.symbol)) {
            yield normalizedMessage
          }
        }
      }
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
