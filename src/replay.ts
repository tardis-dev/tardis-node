import { createReadStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { pipeline } from 'node:stream'
import { once } from 'events'
import { Worker } from 'worker_threads'
import { constants, createGunzip } from 'zlib'
import { BinarySplitBatchStream } from './binarysplit.ts'
import { clearCacheSync } from './clearcache.ts'
import { EXCHANGES, EXCHANGE_CHANNELS_INFO } from './consts.ts'
import { debug } from './debug.ts'
import { addDays, createNormalizedSymbolFilter, getFilters, parseAsUTCDate } from './handy.ts'
import { Mapper, MapperFactory, normalizeBookChanges } from './mappers/index.ts'
import { bitfinexPair, deltaContract } from './mappers/reset.ts'
import { getOptions } from './options.ts'
import { getMessageParser } from './parsemessage.ts'
import { Disconnect, DisconnectScope, Exchange, FilterForExchange, ScopedDisconnectMessage } from './types.ts'
import { WorkerJobPayload, WorkerMessage, WorkerSignal } from './worker.ts'
import { createZstdDecompressor } from './zstd.ts'

type MapperOutput<T> = T extends MapperFactory<any, infer U> ? U : never
type ReplayNormalizedMessage<U extends readonly MapperFactory<any, any>[], Z extends boolean> = Z extends true
  ? MapperOutput<U[number]> | Disconnect
  : MapperOutput<U[number]>

const DATE_MESSAGE_SPLIT_INDEX = 28
const DISCONNECT_PREFIX = Buffer.from('{"tardisType":"disconnect",')

function isScopedDisconnect(line: Buffer) {
  const offset = DATE_MESSAGE_SPLIT_INDEX + 1
  return (
    line[offset + 2] === DISCONNECT_PREFIX[2] &&
    line.length >= offset + DISCONNECT_PREFIX.length &&
    DISCONNECT_PREFIX.compare(line, offset, offset + DISCONNECT_PREFIX.length) === 0
  )
}

const CHUNK_SIZE = 256 * 1024
// Keep decompression lenient for partial gzip responses.
// See https://github.com/request/request/pull/2492 and https://github.com/node-fetch/node-fetch/pull/239.
const GZIP_OPTIONS = {
  chunkSize: CHUNK_SIZE,
  flush: constants.Z_SYNC_FLUSH,
  finishFlush: constants.Z_SYNC_FLUSH
}

type DecodedReplayMessage = { localTimestamp: Date; message: any }
type DecodedDisconnect = { localTimestamp: Date; disconnect: ScopedDisconnectMessage }
type ReplayMessage = DecodedReplayMessage | { localTimestamp: Buffer; message: Buffer } | undefined

export async function* replay<T extends Exchange, U extends boolean = false, Z extends boolean = false>({
  exchange,
  from,
  to,
  filters,
  skipDecoding = undefined,
  withDisconnects = undefined,
  apiKey = undefined,
  withMicroseconds = undefined,
  autoCleanup = undefined,
  waitWhenDataNotYetAvailable = undefined
}: ReplayOptions<T, U, Z>): AsyncIterableIterator<
  Z extends true
    ? U extends true
      ? { localTimestamp: Buffer; message: Buffer } | undefined
      : { localTimestamp: Date; message: any } | undefined
    : U extends true
      ? { localTimestamp: Buffer; message: Buffer }
      : { localTimestamp: Date; message: any }
> {
  let lastMessageWasUndefined = false
  const parseMessage = getMessageParser(exchange)

  const lineBatches = replayLineBatches({ exchange, from, to, filters, apiKey, autoCleanup, waitWhenDataNotYetAvailable })
  for await (const bufferLines of lineBatches) {
    // Decode one line batch in a tight loop, then preserve the public one-message-at-a-time iterator.
    const messages: ReplayMessage[] = []

    for (let i = 0; i < bufferLines.length; i++) {
      const bufferLine = bufferLines[i]
      if (bufferLine.length > 0) {
        const scopedDisconnect = isScopedDisconnect(bufferLine)
        if (scopedDisconnect && withDisconnects !== true) continue
        lastMessageWasUndefined = false
        if (skipDecoding === true) {
          messages.push({
            localTimestamp: bufferLine.slice(0, DATE_MESSAGE_SPLIT_INDEX),
            message: bufferLine.slice(DATE_MESSAGE_SPLIT_INDEX + 1)
          })
        } else {
          const json = bufferLine.toString('utf8', DATE_MESSAGE_SPLIT_INDEX + 1)
          const message = scopedDisconnect ? JSON.parse(json) : parseMessage(json)
          const localTimestamp = parseReplayTimestamp(bufferLine)
          if (withMicroseconds) {
            localTimestamp.μs = parseReplayMicroseconds(bufferLine)
          }

          messages.push({ localTimestamp, message })
        }
      } else if (withDisconnects === true && lastMessageWasUndefined === false) {
        lastMessageWasUndefined = true
        messages.push(undefined)
      }
    }

    // Drain a batch already received from the stream; its iterator surfaces later stream errors on the next read.
    for (let i = 0; i < messages.length; i++) {
      yield messages[i] as any
    }
  }
}

type ReplayLineOptions<T extends Exchange> = Pick<
  ReplayOptions<T, boolean, boolean>,
  'exchange' | 'from' | 'to' | 'filters' | 'apiKey' | 'autoCleanup' | 'waitWhenDataNotYetAvailable'
>

async function* replayLineBatches<T extends Exchange>({
  exchange,
  from,
  to,
  filters,
  apiKey = undefined,
  autoCleanup = undefined,
  waitWhenDataNotYetAvailable = undefined
}: ReplayLineOptions<T>): AsyncIterableIterator<Buffer[]> {
  validateReplayOptions(exchange, from, to, filters)

  const fromDate = parseAsUTCDate(from)
  const toDate = parseAsUTCDate(to)
  const cachedSlicePaths = new Map<string, { slicePath: string; sliceSize: number }>()
  let replayError
  debug('replay for exchange: %s started - from: %s, to: %s, filters: %o', exchange, fromDate.toISOString(), toDate.toISOString(), filters)

  const options = getOptions()

  // initialize worker thread that will fetch and cache data feed slices and "report back" by setting proper key/values in cachedSlicePaths
  const payload: WorkerJobPayload = {
    cacheDir: options.cacheDir,
    endpoint: options.endpoint,
    apiKey: apiKey || options.apiKey,
    dataFeedCompression: options.dataFeedCompression,
    userAgent: options._userAgent,
    fromDate,
    toDate,
    exchange,
    filters: filters || [],
    waitWhenDataNotYetAvailable
  }

  const worker = new Worker(new URL('./worker.js', import.meta.url), {
    workerData: payload
  })

  let workerExited = false

  worker.on('message', (message: WorkerMessage | WorkerSignal.READY_TO_TERMINATE) => {
    if (message === WorkerSignal.READY_TO_TERMINATE) {
      return
    }

    cachedSlicePaths.set(message.sliceKey, {
      slicePath: message.slicePath,
      sliceSize: message.sliceSize
    })
  })

  worker.on('error', (err) => {
    debug('worker error %o', err)

    replayError = err
  })

  worker.on('exit', (code) => {
    workerExited = true
    debug('worker finished with code: %d', code)
  })

  try {
    let currentSliceDate = new Date(fromDate)
    // iterate over every minute in <=from,to> date range
    // get cached slice paths, read them as file streams, decompress, split by new lines and yield as messages
    while (currentSliceDate < toDate) {
      const sliceKey = currentSliceDate.toISOString()

      debug('getting slice: %s, exchange: %s', sliceKey, exchange)

      let cachedSlice
      while (cachedSlice === undefined) {
        cachedSlice = cachedSlicePaths.get(sliceKey)

        // if something went wrong(network issue, auth issue, gunzip issue etc)
        if (replayError !== undefined) {
          throw replayError
        }

        if (cachedSlice === undefined) {
          // if the requested slice is not ready yet, wait for the worker to report another cached slice
          debug('waiting for slice: %s, exchange: %s', sliceKey, exchange)
          await once(worker, 'message')
        }
      }

      // response is a path to file on disk let' read it as stream
      const { slicePath: cachedSlicePath, sliceSize } = cachedSlice
      const isZstdSlice = cachedSlicePath.endsWith('.zst')
      const { promise: pipelineDone, resolve: onPipelineDone } = Promise.withResolvers<void>()
      const linesStream = pipeline(
        createReadStream(cachedSlicePath, { highWaterMark: CHUNK_SIZE }),
        isZstdSlice ? createZstdDecompressor(CHUNK_SIZE) : createGunzip(GZIP_OPTIONS),
        new BinarySplitBatchStream(),
        (err) => {
          if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
            debug('%s slice pipeline error %o', isZstdSlice ? 'zstd' : 'gzip', err)
          }
          onPipelineDone()
        }
      )

      let linesCount = 0

      try {
        for await (const bufferLines of linesStream.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer[]>) {
          linesCount += bufferLines.length
          yield bufferLines
        }
      } finally {
        linesStream.destroy()
        await pipelineDone
      }

      debug('processed slice: %s, exchange: %s, count: %d', sliceKey, exchange, linesCount)

      // remove slice key from the map as it's already processed
      cachedSlicePaths.delete(sliceKey)

      if (autoCleanup) {
        await cleanupSlice(cachedSlicePath)
      }
      // move by the number of minutes covered by this cached response
      currentSliceDate.setUTCMinutes(currentSliceDate.getUTCMinutes() + sliceSize)
    }

    debug(
      'replay for exchange: %s finished - from: %s, to: %s, filters: %o',
      exchange,
      fromDate.toISOString(),
      toDate.toISOString(),
      filters
    )
  } finally {
    if (autoCleanup) {
      debug(
        'replay for exchange %s auto cleanup started - from: %s, to: %s, filters: %o',
        exchange,
        fromDate.toISOString(),
        toDate.toISOString(),
        filters
      )
      let startDate = new Date(fromDate)
      while (startDate < toDate) {
        clearCacheSync(exchange, filters, startDate.getUTCFullYear(), startDate.getUTCMonth() + 1, startDate.getUTCDate())

        startDate = addDays(startDate, 1)
      }

      debug(
        'replay for exchange %s auto cleanup finished - from: %s, to: %s, filters: %o',
        exchange,
        fromDate.toISOString(),
        toDate.toISOString(),
        filters
      )
    }

    if (workerExited === false) {
      await terminateWorker(worker, 500)
    }
  }
}

async function cleanupSlice(slicePath: string) {
  try {
    await rm(slicePath, { force: true })
  } catch (e) {
    debug('cleanupSlice error %s %o', slicePath, e)
  }
}

function parseReplayMicroseconds(bufferLine: Buffer) {
  return (bufferLine[23] - 48) * 100 + (bufferLine[24] - 48) * 10 + (bufferLine[25] - 48)
}

function parseReplayTimestamp(bufferLine: Buffer) {
  // Recorder writes yyyy-MM-ddTHH:mm:ss.fffffffZ.
  return new Date(
    Date.UTC(
      parseReplayTwoDigits(bufferLine, 0) * 100 + parseReplayTwoDigits(bufferLine, 2),
      parseReplayTwoDigits(bufferLine, 5) - 1,
      parseReplayTwoDigits(bufferLine, 8),
      parseReplayTwoDigits(bufferLine, 11),
      parseReplayTwoDigits(bufferLine, 14),
      parseReplayTwoDigits(bufferLine, 17),
      parseReplayThreeDigits(bufferLine, 20)
    )
  )
}

function parseReplayTwoDigits(bufferLine: Buffer, start: number) {
  return (bufferLine[start] - 48) * 10 + (bufferLine[start + 1] - 48)
}

function parseReplayThreeDigits(bufferLine: Buffer, start: number) {
  return (bufferLine[start] - 48) * 100 + (bufferLine[start + 1] - 48) * 10 + (bufferLine[start + 2] - 48)
}

// gracefully terminate worker
async function terminateWorker(worker: Worker, waitTimeout: number) {
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timeoutId)
      worker.off('message', onMessage)
      worker.off('exit', finish)
      resolve()
    }

    const onMessage = (signal: unknown) => {
      if (signal === WorkerSignal.READY_TO_TERMINATE) {
        finish()
      }
    }

    const timeoutId = setTimeout(finish, waitTimeout)
    worker.on('message', onMessage)
    worker.once('exit', finish)
    worker.postMessage(WorkerSignal.BEFORE_TERMINATE)
  })

  await worker.terminate()
}

export function replayNormalized<T extends Exchange, U extends MapperFactory<T, any>[], Z extends boolean = false>(
  {
    exchange,
    symbols,
    from,
    to,
    withDisconnectMessages = undefined,
    apiKey = undefined,
    autoCleanup = undefined,
    waitWhenDataNotYetAvailable = undefined
  }: ReplayNormalizedOptions<T, Z>,
  ...normalizers: U
): AsyncIterableIterator<ReplayNormalizedMessage<U, Z>> {
  const fromDate = parseAsUTCDate(from)
  const toDate = parseAsUTCDate(to)

  validateReplayNormalizedOptions(fromDate, normalizers)

  const createMappersAt = (localTimestamp: Date) => normalizers.map((normalizer) => normalizer(exchange, localTimestamp))
  const initialMappers = createMappersAt(fromDate)
  const filters = getFilters(initialMappers, symbols)

  // filter normalized messages by symbol as some exchanges do not provide server side filtering so we could end up with messages
  // for symbols we've not requested for
  const segments = getReplayNormalizedSegments(exchange, normalizers, fromDate, toDate)

  if (segments.length <= 1) {
    const filter = createNormalizedSymbolFilter(symbols, filters)
    const lineBatches = replayLineBatches({
      exchange,
      from,
      to,
      filters,
      apiKey,
      autoCleanup,
      waitWhenDataNotYetAvailable
    })

    return normalizeReplayLineBatches(exchange, symbols, lineBatches, initialMappers, normalizers, withDisconnectMessages, filter)
  }

  return replayNormalizedSegments()

  async function* replayNormalizedSegments() {
    for (let i = 0; i < segments.length; i++) {
      const { from: segmentFrom, to: segmentTo } = segments[i]
      const segmentMappers = i === 0 ? initialMappers : createMappersAt(segmentFrom)
      const segmentFilters = getFilters(segmentMappers, symbols)
      const segmentFilter = createNormalizedSymbolFilter(symbols, segmentFilters)

      const segmentLineBatches = replayLineBatches({
        exchange,
        from: segmentFrom.toISOString(),
        to: segmentTo.toISOString(),
        filters: segmentFilters,
        apiKey,
        autoCleanup,
        waitWhenDataNotYetAvailable
      })

      yield* normalizeReplayLineBatches(
        exchange,
        symbols,
        segmentLineBatches,
        segmentMappers,
        normalizers,
        withDisconnectMessages,
        segmentFilter
      )
    }
  }
}

async function* normalizeReplayLineBatches(
  exchange: Exchange,
  symbols: string[] | undefined,
  lineBatches: AsyncIterableIterator<Buffer[]>,
  initialMappers: Mapper<any, any>[],
  normalizers: MapperFactory<any, any>[],
  withDisconnectMessages: boolean | undefined,
  filter?: (symbol: string) => boolean
) {
  // This intentionally keeps mapper calls lazy. Custom normalizers must not process later raw messages before the consumer asks for them.
  const parseMessage = getMessageParser(exchange)
  // Some channels are keyed by an underlying rather than the emitted contract.
  const seenSymbols = normalizers.map(({ dataType }) =>
    withDisconnectMessages &&
    !filter &&
    (dataType === 'derivative_ticker' || dataType === 'option_summary' || (exchange === 'huobi-dm' && dataType === 'liquidation'))
      ? new Set<string>()
      : undefined
  )
  let previousLocalTimestamp: Date | undefined
  let activeMappers: Mapper<any, any>[] | undefined = initialMappers
  if (activeMappers.length === 0) {
    throw new Error(`Can't normalize data without any normalizers provided`)
  }

  for await (const bufferLines of lineBatches) {
    const decodedMessages: (DecodedReplayMessage | DecodedDisconnect | undefined)[] = []
    let decodingFailed = false
    let decodingError: unknown
    try {
      for (let i = 0; i < bufferLines.length; i++) {
        const bufferLine = bufferLines[i]
        if (bufferLine.length === 0) {
          decodedMessages.push(undefined)
        } else {
          const json = bufferLine.toString('utf8', DATE_MESSAGE_SPLIT_INDEX + 1)
          const localTimestamp = parseReplayTimestamp(bufferLine)
          localTimestamp.μs = parseReplayMicroseconds(bufferLine)
          if (isScopedDisconnect(bufferLine)) {
            decodedMessages.push({ localTimestamp, disconnect: JSON.parse(json) })
          } else {
            decodedMessages.push({ localTimestamp, message: parseMessage(json) })
          }
        }
      }
    } catch (error) {
      decodingFailed = true
      decodingError = error
    }

    for (let i = 0; i < decodedMessages.length; i++) {
      const decodedMessage = decodedMessages[i]
      if (decodedMessage === undefined) {
        if (activeMappers === undefined) {
          continue
        }

        activeMappers = undefined
        for (const seen of seenSymbols) seen?.clear()
        if (withDisconnectMessages === true && previousLocalTimestamp !== undefined) {
          const disconnect: Disconnect = {
            type: 'disconnect',
            exchange,
            localTimestamp: previousLocalTimestamp,
            symbols: undefined
          }
          yield disconnect as any
        }
        continue
      }

      const { localTimestamp } = decodedMessage

      if (activeMappers === undefined) {
        activeMappers = normalizers.map((normalizer) => normalizer(exchange, localTimestamp))
      }
      if ('disconnect' in decodedMessage) {
        const disconnects = resetScopedMappers(
          exchange,
          localTimestamp,
          decodedMessage.disconnect,
          activeMappers,
          normalizers,
          symbols,
          seenSymbols
        )
        if (withDisconnectMessages) {
          for (const disconnect of disconnects) yield disconnect
        }
        continue
      }
      const { message } = decodedMessage
      previousLocalTimestamp = localTimestamp

      for (let mapperIndex = 0; mapperIndex < activeMappers.length; mapperIndex++) {
        const mapper = activeMappers[mapperIndex]
        if (mapper.canHandle(message)) {
          const mappedMessages = mapper.map(message, localTimestamp)
          if (!mappedMessages) {
            continue
          }

          for (const normalizedMessage of mappedMessages) {
            if (filter === undefined || filter(normalizedMessage.symbol)) {
              seenSymbols[mapperIndex]?.add(normalizedMessage.symbol)
              yield normalizedMessage
            }
          }
        }
      }
    }

    if (decodingFailed) {
      throw decodingError
    }
  }
}

function disconnectSymbol(exchange: Exchange, symbol: string) {
  if (exchange === 'bitfinex' || exchange === 'bitfinex-derivatives') return bitfinexPair(symbol).toUpperCase()
  if (exchange === 'delta' || exchange === 'delta-india') return deltaContract(symbol).toUpperCase()
  if (exchange === 'coinflex') return symbol
  return symbol.toUpperCase()
}

// Reverse the mapper's own channel-specific filters so one index can affect several contracts.
function contractsByFilterSymbol(exchange: Exchange, mapper: Mapper<any, any>, channels: string[], candidates: Iterable<string>) {
  const contracts = new Map<string, string[]>()
  for (const candidate of candidates) {
    for (const filter of mapper.getFilters([candidate])) {
      if (!channels.includes(filter.channel)) continue
      for (const id of filter.symbols?.length ? filter.symbols : [candidate]) {
        const key = disconnectSymbol(exchange, id)
        const symbols = contracts.get(key) ?? []
        symbols.push(disconnectSymbol(exchange, candidate))
        contracts.set(key, symbols)
      }
    }
  }
  return contracts
}

function resetScopedMappers(
  exchange: Exchange,
  localTimestamp: Date,
  marker: ScopedDisconnectMessage,
  mappers: Mapper<any, any>[],
  normalizers: MapperFactory<any, any>[],
  requested: string[] = [],
  seenSymbols: (Set<string> | undefined)[]
): Disconnect[] {
  if (!Array.isArray(marker.scope)) return []
  const entries: readonly DisconnectScope[] = marker.scope

  type DisconnectGroup = {
    symbols: string[] | undefined
    dataTypes: Set<string> | undefined
    matched: { channels: Set<string>; symbols: Set<string> }[]
  }
  const groups = new Map<string, DisconnectGroup>()

  for (const [i, mapper] of mappers.entries()) {
    const filters = mapper.getFilters(requested)
    const scope: DisconnectScope[] = []
    const affected = new Set<string>()
    let wholeChannel = false
    const matchedEntries: { index: number; channels: string[]; rawSymbols: string[] | undefined }[] = []

    for (const [j, entry] of entries.entries()) {
      if (!Array.isArray(entry?.channels)) continue
      const channels = entry.channels.filter((channel) => filters.some((filter) => filter.channel === channel))
      if (!channels.length) continue

      const candidates = requested.length ? requested : seenSymbols[i]
      const contracts = entry.symbols && candidates ? contractsByFilterSymbol(exchange, mapper, channels, candidates) : undefined
      const rawSymbols = entry.symbols?.filter((raw) => {
        const symbol = disconnectSymbol(exchange, raw)
        const matches = contracts?.get(symbol)
        if (matches) {
          for (const match of matches) affected.add(match)
        } else if (requested.length) {
          return false
        } else {
          affected.add(exchange === 'woo-x' && channels.includes('indexprice') ? symbol.replace('SPOT_', 'PERP_') : symbol)
        }
        return true
      })
      if (rawSymbols?.length === 0) continue
      if (rawSymbols === undefined) wholeChannel = true
      matchedEntries.push({ index: j, channels, rawSymbols })
      scope.push(rawSymbols ? { channels, symbols: rawSymbols } : { channels })
    }
    if (!scope.length) continue

    const normalizer = normalizers[i]
    if (mapper.reset) {
      mapper.reset(scope)
    } else {
      mappers[i] = normalizer(exchange, localTimestamp)
      if (!normalizer.dataType) wholeChannel = true
    }

    const groupSymbols = wholeChannel ? undefined : [...affected]
    const sortedKey = groupSymbols ? [...groupSymbols].sort().join('\0') : '*'
    const groupKey = `${normalizer.dataType ? 'typed' : 'custom'}:${sortedKey}`
    let group = groups.get(groupKey)
    if (!group) {
      group = {
        symbols: groupSymbols,
        dataTypes: normalizer.dataType ? new Set<string>() : undefined,
        matched: entries.map(() => ({ channels: new Set<string>(), symbols: new Set<string>() }))
      }
      groups.set(groupKey, group)
    }
    if (normalizer.dataType) group.dataTypes!.add(normalizer.dataType)
    for (const { index, channels, rawSymbols } of matchedEntries) {
      for (const channel of channels) group.matched[index].channels.add(channel)
      for (const symbol of rawSymbols ?? []) group.matched[index].symbols.add(symbol)
    }
  }

  const reason = typeof marker.reason === 'string' ? marker.reason : undefined
  const disconnects: Disconnect[] = []
  for (const group of groups.values()) {
    const scope: DisconnectScope[] = []
    for (const [i, entry] of entries.entries()) {
      if (!Array.isArray(entry?.channels)) continue
      const channels = entry.channels.filter((channel) => group.matched[i].channels.has(channel))
      if (channels.length === 0) continue
      const symbols = entry.symbols?.filter((symbol) => group.matched[i].symbols.has(symbol))
      scope.push(symbols ? { channels, symbols } : { channels })
    }
    if (!scope.length) continue
    disconnects.push({
      type: 'disconnect',
      exchange,
      localTimestamp,
      symbols: group.symbols,
      scope,
      ...(reason !== undefined && { reason }),
      ...(group.dataTypes?.size && { dataTypes: [...group.dataTypes] })
    })
  }
  return disconnects
}

function getReplayNormalizedSegments<T extends Exchange>(exchange: T, normalizers: MapperFactory<T, any>[], fromDate: Date, toDate: Date) {
  const fromTime = fromDate.valueOf()
  const toTime = toDate.valueOf()
  if (Number.isFinite(fromTime) === false || Number.isFinite(toTime) === false || fromTime >= toTime) {
    return [{ from: fromDate, to: toDate }]
  }

  const switchTimes = new Set<number>()
  for (const normalizer of normalizers) {
    const switchDates = normalizer.getSwitchDates?.(exchange) ?? []
    for (const switchDate of switchDates) {
      const switchTime = switchDate.valueOf()
      if (fromTime < switchTime && switchTime < toTime) {
        switchTimes.add(switchTime)
      }
    }
  }

  const switchDates = [...switchTimes].sort((a, b) => a - b).map((switchTime) => new Date(switchTime))
  const segments: { from: Date; to: Date }[] = []
  let segmentFrom = fromDate

  for (const switchDate of switchDates) {
    segments.push({ from: segmentFrom, to: switchDate })
    segmentFrom = switchDate
  }
  segments.push({ from: segmentFrom, to: toDate })

  return segments
}

function validateReplayOptions<T extends Exchange>(exchange: T, from: string, to: string, filters: FilterForExchange[T][]) {
  if (!exchange || EXCHANGES.includes(exchange) === false) {
    throw new Error(`Invalid "exchange" argument: ${exchange}. Please provide one of the following exchanges: ${EXCHANGES.join(', ')}.`)
  }

  if (!from || isNaN(Date.parse(from))) {
    throw new Error(`Invalid "from" argument: ${from}. Please provide valid date string.`)
  }

  if (!to || isNaN(Date.parse(to))) {
    throw new Error(`Invalid "to" argument: ${to}. Please provide valid date string.`)
  }

  if (parseAsUTCDate(to) < parseAsUTCDate(from)) {
    throw new Error(`Invalid "to" and "from" arguments combination. Please provide "to" date that is later than "from" date.`)
  }

  if (filters && filters.length > 0) {
    for (let i = 0; i < filters.length; i++) {
      const filter = filters[i]

      if (!filter.channel || (EXCHANGE_CHANNELS_INFO[exchange] as any).includes(filter.channel) === false) {
        throw new Error(
          `Invalid "filters[].channel" argument: ${filter.channel}. Please provide one of the following channels: ${EXCHANGE_CHANNELS_INFO[
            exchange
          ].join(', ')}.`
        )
      }

      if (filter.symbols && Array.isArray(filter.symbols) === false) {
        throw new Error(`Invalid "filters[].symbols" argument: ${filter.symbols}. Please provide array of symbol strings`)
      }
    }
  }
}

function validateReplayNormalizedOptions(fromDate: Date, normalizers: MapperFactory<any, any>[]) {
  const hasBookChangeNormalizer = normalizers.some((n) => n === normalizeBookChanges)
  const dateDoesNotStartAtTheBeginningOfTheDay = fromDate.getUTCHours() !== 0 || fromDate.getUTCMinutes() !== 0

  if (hasBookChangeNormalizer && dateDoesNotStartAtTheBeginningOfTheDay) {
    debug('Initial order book snapshots are available only at 00:00 UTC')
  }
}

export type ReplayOptions<T extends Exchange, U extends boolean = false, Z extends boolean = false> = {
  readonly exchange: T
  readonly from: string
  readonly to: string
  readonly filters: FilterForExchange[T][]
  readonly skipDecoding?: U
  readonly withDisconnects?: Z
  readonly apiKey?: string
  readonly withMicroseconds?: boolean
  readonly autoCleanup?: boolean
  readonly waitWhenDataNotYetAvailable?: boolean | number
}

export type ReplayNormalizedOptions<T extends Exchange, U extends boolean = false> = {
  readonly exchange: T
  readonly symbols?: string[]
  readonly from: string
  readonly to: string
  readonly withDisconnectMessages?: U
  readonly apiKey?: string
  readonly autoCleanup?: boolean
  readonly waitWhenDataNotYetAvailable?: boolean | number
}
