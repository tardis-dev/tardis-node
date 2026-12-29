import { afterEach, mock, test } from 'node:test'
import { EventEmitter } from 'node:events'
import { assert } from './assertions.ts'
import type { Exchange, OptionSummary } from '../dist/index.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'

const tempDirs: string[] = []
let feed = ''
let requests: { fromDate: Date; toDate: Date; filters: unknown }[] = []

class MockWorker extends EventEmitter {
  constructor(_url: URL, options: { workerData: any }) {
    super()

    const tempDir = mkdtempSync(path.join(os.tmpdir(), 'tardis-node-replay-normalized-batching-'))
    tempDirs.push(tempDir)
    requests.push(options.workerData)

    setImmediate(() => {
      const slicePath = path.join(tempDir, 'slice.json.gz')
      writeFileSync(slicePath, gzipSync(feed))
      this.emit('message', {
        sliceKey: options.workerData.fromDate.toISOString(),
        slicePath,
        sliceSize: 1
      })
    })
  }

  postMessage(signal: string) {
    if (signal === 'BEFORE_TERMINATE') {
      setImmediate(() => this.emit('message', 'READY_TO_TERMINATE'))
    }
  }

  async terminate() {
    return 0
  }
}

mock.module('worker_threads', {
  exports: {
    Worker: MockWorker,
    isMainThread: true,
    parentPort: undefined,
    workerData: undefined
  }
})

const {
  compute,
  computeBookSnapshots,
  computeTradeBars,
  normalizeBookChanges,
  normalizeDerivativeTickers,
  normalizeOptionsSummary,
  normalizeTrades,
  replay,
  replayNormalized
} = await import('../dist/index.js')

afterEach(() => {
  feed = ''
  requests = []
  for (const tempDir of tempDirs.splice(0)) {
    rmSync(tempDir, { force: true, recursive: true })
  }
})

test('trade ids too large for JavaScript numbers are not rounded', async () => {
  // The numbers are in the text because JavaScript would round them in an object.
  const trades: [Exchange, string, string[]][] = [
    [
      'huobi-dm-linear-swap',
      '{"ch":"market.BTC-USDT.trade.detail","ts":1796083217246,"tick":{"id":100136131718147,"ts":1796083217243,"data":[{"amount":8,"quantity":0.008,"trade_turnover":476.7144,"ts":1796083217243,"id":1001361317181470000,"price":59589.3,"direction":"sell","is_rpi_trade":false},{"amount":4,"quantity":0.004,"trade_turnover":238.3564,"ts":1796083217243,"id":1001361317181470001,"price":59589.1,"direction":"sell","is_rpi_trade":false}]}}',
      ['1001361317181470000', '1001361317181470001']
    ],
    [
      'crypto-com',
      '{"code":0,"method":"subscribe","result":{"instrument_name":"AERGO_BTC","subscription":"trade.AERGO_BTC","channel":"trade","data":[{"dataTime":1656633599979,"d":2643981866627303306,"s":"SELL","p":0.0000058818,"q":0.1,"t":1656633599976,"i":"AERGO_BTC"}]}}',
      ['2643981866627303306']
    ],
    [
      'bithumb',
      '{"type":"trade","code":"KRW-BTC","trade_price":116281000,"trade_volume":0.0012,"ask_bid":"ASK","trade_timestamp":1790071151078,"sequential_id":1077860633149466018,"timestamp":1790071151369,"stream_type":"REALTIME"}',
      ['1077860633149466018']
    ]
  ]
  for (const [exchange, message, ids] of trades) {
    feed = `2026-07-01T00:00:00.0000000Z ${message}\n`
    const output = await Array.fromAsync(replayNormalized({ ...normalizedOptions(), exchange }, normalizeTrades))
    assert.deepStrictEqual(
      output.map((message) => 'id' in message && message.id),
      ids
    )
  }
})

test('a replay across a mapper switch date requests and maps the channel of each side, only for the requested symbol', async () => {
  const oldTrade = { ts: '1777334340000', price: '1', size: '2', side: 'buy', tradeId: 'old' }
  const newTrade = { T: 1777334400000, p: '1', v: '2', S: 'buy', i: 'new' }
  feed = messageLines(
    { action: 'update', arg: { channel: 'trade', instId: 'BTCUSDT' }, data: [oldTrade] },
    { action: 'update', arg: { channel: 'trade', instId: 'ETHUSDT' }, data: [oldTrade] },
    { action: 'update', arg: { topic: 'publicTrade', symbol: 'BTCUSDT' }, data: [newTrade] }
  )
  const options = { exchange: 'bitget' as const, symbols: ['BTCUSDT'], from: '2026-04-27T23:59:00.000Z', to: '2026-04-28T00:01:00.000Z' }
  const trades = await Array.fromAsync(replayNormalized(options, normalizeTrades))

  assert.deepStrictEqual(
    trades.map((trade) => trade.id),
    ['old', 'new']
  )
  assert.deepStrictEqual(
    requests.map(({ fromDate, toDate, filters }) => [fromDate.toISOString(), toDate.toISOString(), filters]),
    [
      ['2026-04-27T23:59:00.000Z', '2026-04-28T00:00:00.000Z', [{ channel: 'trade', symbols: ['BTCUSDT'] }]],
      ['2026-04-28T00:00:00.000Z', '2026-04-28T00:01:00.000Z', [{ channel: 'publicTrade', symbols: ['BTCUSDT'] }]]
    ]
  )
})

test('preserves mapper order, disconnects, and microsecond timestamps across a replay batch', async () => {
  feed = [line(1), line(2), '', '', line(3, '30.1234567')].join('\n') + '\n'

  const instances = new Map<string, number>()
  const messages = []
  for await (const message of replayNormalized(
    normalizedOptions(true),
    resetAwareNormalizer('first', instances),
    resetAwareNormalizer('second', instances)
  )) {
    messages.push(message)
  }

  assert.deepStrictEqual(
    messages.map((message) => (message.type === 'disconnect' ? 'disconnect' : 'id' in message ? message.id : message.type)),
    ['first-1-1', 'second-1-1', 'first-1-2', 'second-1-2', 'disconnect', 'first-2-3', 'second-2-3']
  )
  assert.deepStrictEqual(Object.fromEntries(instances), { first: 2, second: 2 })
  const lastMessage = messages.at(-1)
  assert.ok(lastMessage !== undefined && lastMessage.type === 'trade')
  assert.strictEqual(lastMessage.localTimestamp.toISOString(), '2026-07-01T00:00:30.123Z')
  assert.strictEqual(lastMessage.localTimestamp.μs, 456)
})

test('raw replay yields disconnect markers only with disconnects, decoded or not', async () => {
  const marker = { tardisType: 'disconnect', reason: 'sequence_gap', scope: [{ channels: ['trade'], symbols: ['btcusdt'] }] }
  feed = messageLines(marker, undefined, { sequence: 1 })
  for (const skipDecoding of [false, true]) {
    const encode = (message: unknown) => (skipDecoding && message !== undefined ? Buffer.from(JSON.stringify(message)) : message)
    const replayed = async (withDisconnects: boolean) =>
      (await Array.fromAsync(replay({ ...rawOptions({ withDisconnects }), skipDecoding }))).map((entry) => entry?.message)
    assert.deepStrictEqual(await replayed(false), [encode({ sequence: 1 })])
    assert.deepStrictEqual(await replayed(true), [marker, undefined, { sequence: 1 }].map(encode))
  }
})

test('scoped disconnect markers restart only the named channels of requested symbols', async () => {
  const scope = [
    { channels: ['depth', 'depthSnapshot'], symbols: ['btcusdt', 'dogeusdt'] },
    { channels: ['trade'], symbols: ['ethusdt', 'xrpusdt'] }
  ]
  const symbols = ['btcusdt', 'ethusdt']
  const trades = symbols.map((s) => ({ stream: s + '@trade', data: { s: s.toUpperCase(), t: 1, p: '100', q: '1', T: 1782864000000 } }))
  const books = (price: string) =>
    symbols.map((s) => ({ stream: s + '@depthSnapshot', generated: true, data: { lastUpdateId: 1, bids: [[price, '1']], asks: [] } }))
  const ethUpdate = { stream: 'ethusdt@depth@100ms', data: { E: 1782864001000, s: 'ETHUSDT', U: 2, u: 2, b: [['101', '1']], a: [] } }
  const partial = { tardisType: 'disconnect', reason: 'connection_error', scope }
  const wholeChannel = { tardisType: 'disconnect', scope: [{ channels: ['depth'] }] }
  feed = messageLines(...books('100'), ...trades, partial, ...books('105'), ethUpdate, ...trades, wholeChannel, ...books('110'))
  const options = { ...normalizedOptions(true), symbols }
  const computables = [computeTradeBars({ kind: 'tick', interval: 2 }), computeBookSnapshots({ depth: 1, interval: 0 })]
  const output = await Array.fromAsync(compute(replayNormalized(options, normalizeTrades, normalizeBookChanges), ...computables))

  const disconnects = output.filter((m) => m.type === 'disconnect')
  assert.deepStrictEqual(disconnects, [
    disconnectAt(4, { symbols: ['ETHUSDT'], dataType: 'trade', reason: partial.reason }),
    disconnectAt(4, { symbols: ['BTCUSDT'], dataType: 'book_change', reason: partial.reason }),
    disconnectAt(10, { dataType: 'book_change' })
  ])
  // Only the BTC bar survives. The ETH book ignores its second snapshot.
  const bars = output.filter((m) => m.type === 'trade_bar').map((m) => `${m.symbol} ${m.trades}`)
  assert.deepStrictEqual(bars, ['BTCUSDT 2'])
  const snapshots = output.filter((m) => m.type === 'book_snapshot').map((m) => `${m.symbol} ${m.bids[0].price}`)
  assert.deepStrictEqual(snapshots, ['BTCUSDT 100', 'ETHUSDT 100', 'BTCUSDT 105', 'ETHUSDT 101', 'BTCUSDT 110', 'ETHUSDT 110'])
})

test('scoped disconnect markers match requested symbols in the spelling of normalized data', async () => {
  for (const [exchange, recorded, normalized] of [
    ['gemini', 'btcusd', 'BTCUSD'],
    ['kraken', 'AAPLx/USD', 'AAPLx/USD']
  ] as const) {
    feed = messageLines({ tardisType: 'disconnect', scope: [{ channels: ['trade'], symbols: [recorded, 'OTHER'] }] })
    const options = { ...normalizedOptions(true), exchange, symbols: [normalized] }
    const messages = await Array.fromAsync(replayNormalized(options, normalizeTrades))
    assert.deepStrictEqual(messages, [{ ...disconnectAt(0, { symbols: [normalized], dataType: 'trade' }), exchange }])
  }
})

test('derivative tickers start again after a disconnect of their own symbol', async () => {
  const values = { symbol: 'BTCUSDT', lastPrice: '28560.00', markPrice: '28560.00', indexPrice: '28566.94', openInterest: '449736676' }
  const bybit = { topic: 'tickers.BTCUSDT', type: 'snapshot', data: values, ts: 1782864000000 }
  const result = [{ contract: 'BTC_USDT', last: '5.67', funding_rate: '0.0001', mark_price: '5.735', index_price: '5.734' }]
  const gate = { time_ms: 1782864000000, channel: 'futures.tickers', event: 'update', result }
  // Binance builds a ticker from several channels. Only the one with the last price restarts here.
  const mark = { e: 'markPriceUpdate', E: 1782864000000, s: 'BTCUSDT', p: '60929.47551449', i: '60958.67195652', r: '0.00009400' }
  const binance = [
    { stream: 'btcusdt@markPrice@1s', data: { ...mark, T: 1782892800000 } },
    { stream: 'btcusdt@ticker', data: { e: '24hrTicker', E: 1782864000766, s: 'BTCUSDT', c: '60924.20' } }
  ]
  const delta = { p: '60934.79996883', sy: 'MARK:BTCUSD', ts: 1782864000483640, type: 'mark_price' }
  const disconnect = (channel: string, symbol: string) => ({
    tardisType: 'disconnect',
    scope: [{ channels: [channel], symbols: [symbol] }]
  })
  for (const [exchange, messages, channel, symbol] of [
    ['bybit', [bybit], 'tickers', 'BTCUSDT'],
    ['gate-io-futures', [gate], 'tickers', 'BTC_USDT'],
    ['binance-futures', binance, 'ticker', 'btcusdt'],
    ['delta-india', [delta], 'mark_price', 'MARK:BTCUSD']
  ] as const) {
    // The same messages after the disconnect give the same tickers again, one per message.
    feed = messageLines(...messages, disconnect(channel, 'OTHER'), ...messages, disconnect(channel, symbol), ...messages)
    const tickers = await Array.fromAsync(replayNormalized({ ...normalizedOptions(), exchange }, normalizeDerivativeTickers))
    assert.strictEqual(tickers.length, 2 * messages.length, exchange)
    const [first, again] = [tickers.slice(0, messages.length), tickers.slice(messages.length)]
    const restartedAt = 2 * messages.length + 2
    assert.deepStrictEqual(
      again.map((ticker) => ({ ...ticker, localTimestamp: ticker.localTimestamp.getUTCSeconds() })),
      first.map((ticker, index) => ({ ...ticker, localTimestamp: restartedAt + index })),
      exchange
    )
  }
})

test('option summaries forget the values of a disconnected channel until it sends them again', async () => {
  const okx = 'BTC-USD-261230-47500-P'
  const okxData = (channel: string, data: object) => ({
    arg: { channel, instId: okx },
    data: [{ instId: okx, ts: '1782864000000', ...data }]
  })
  const binance = 'BTC-261230-90000-C'
  const binanceData = (stream: string, data: object) => ({ stream, data })
  const disconnect = (channel: string, symbol: string) => ({
    tardisType: 'disconnect',
    scope: [{ channels: [channel], symbols: [symbol] }]
  })

  for (const [exchange, sources, summary, disconnects, values, cleared] of [
    [
      'okex-options',
      [
        okxData('tickers', { last: '0.25', bidPx: '0.2', bidSz: '1', askPx: '0.3', askSz: '2' }),
        okxData('open-interest', { oi: '77' }),
        okxData('mark-price', { markPx: '0.22' }),
        { arg: { channel: 'index-tickers', instId: 'BTC-USD' }, data: [{ instId: 'BTC-USD', idxPx: '65000' }] }
      ],
      okxData('opt-summary', { uly: 'BTC-USD', markVol: '0.55' }),
      [disconnect('tickers', okx)],
      { bestBidPrice: 0.2, lastPrice: 0.25, openInterest: 77, markPrice: 0.22, underlyingPrice: 65000 },
      [{ bestBidPrice: undefined, lastPrice: undefined, openInterest: undefined, markPrice: undefined, underlyingPrice: 65000 }]
    ],
    [
      'binance-european-options',
      [
        binanceData(`${binance.toLowerCase()}@optionTicker`, { s: binance, c: '120' }),
        binanceData('btcusdt@optionOpenInterest@261230', [{ s: binance, o: '77' }])
      ],
      binanceData('btcusdt@optionMarkPrice', [{ s: binance, E: 1782864000000, mp: '121', i: '87000', bo: '119', bq: '1' }]),
      [disconnect('optionTicker', binance.toLowerCase()), disconnect('optionOpenInterest', 'btcusdt')],
      { bestBidPrice: 119, lastPrice: 120, openInterest: 77, markPrice: 121, underlyingPrice: 87000 },
      [
        { bestBidPrice: 119, lastPrice: undefined, openInterest: 77, markPrice: 121, underlyingPrice: 87000 },
        { bestBidPrice: 119, lastPrice: undefined, openInterest: undefined, markPrice: 121, underlyingPrice: 87000 }
      ]
    ]
  ] as const) {
    const other = disconnect(disconnects[0].scope[0].channels[0], 'OTHER')
    const disconnected = [other, ...disconnects].flatMap((message) => [message, summary])
    feed = messageLines(...sources, summary, ...disconnected, ...sources, summary)
    const summaries = (await Array.fromAsync(
      replayNormalized({ ...normalizedOptions(), exchange }, normalizeOptionsSummary)
    )) as OptionSummary[]
    assert.deepStrictEqual(
      summaries.map(({ bestBidPrice, lastPrice, openInterest, markPrice, underlyingPrice }) => ({
        bestBidPrice,
        lastPrice,
        openInterest,
        markPrice,
        underlyingPrice
      })),
      [values, values, ...cleared, values],
      exchange
    )
  }
})

test('unscoped disconnect markers restart every mapper as an empty line does, and each one is reported', async () => {
  const scoped = { tardisType: 'disconnect', scope: [{ channels: ['trade'] }] }
  const full = { tardisType: 'disconnect', reason: 'scheduled_refresh' }
  feed = messageLines({ sequence: 1 }, scoped, undefined, { sequence: 2 }, full, { tardisType: 'disconnect' }, { sequence: 3 })
  const messages = await Array.fromAsync(replayNormalized(normalizedOptions(true), resetAwareNormalizer('first', new Map())))

  // A restarted mapper without a data type is not reported, but the next empty line is dated by its marker.
  assert.deepStrictEqual(
    messages.map((message) => ('id' in message ? message.id : message)),
    ['first-1-1', disconnectAt(1), 'first-2-2', disconnectAt(4, { reason: 'scheduled_refresh' }), disconnectAt(5), 'first-3-3']
  )
})

test('does not silently skip malformed data', async () => {
  feed = `${line(1)}\n2026-07-01T00:00:00.0000001Z {invalid\n`

  await assert.rejects(replay(rawOptions()).next(), SyntaxError)
  await assert.rejects(Array.fromAsync(replayNormalized(normalizedOptions(), resetAwareNormalizer('first', new Map()))), SyntaxError)
})

function normalizedOptions(withDisconnectMessages = false) {
  return {
    exchange: 'binance' as const,
    from: '2026-07-01T00:00:00.000Z',
    to: '2026-07-01T00:01:00.000Z',
    withDisconnectMessages
  }
}

function rawOptions(options: { withDisconnects?: boolean } = {}) {
  return {
    exchange: 'binance' as const,
    filters: [{ channel: 'trade' as const }],
    from: '2026-07-01T00:00:00.000Z',
    to: '2026-07-01T00:01:00.000Z',
    ...options
  }
}

function line(sequence: number, time = '00.0000000') {
  return `2026-07-01T00:00:${time}Z ${JSON.stringify({ sequence })}`
}

// One message per second. An undefined entry is an empty line.
function messageLines(...messages: unknown[]) {
  const time = (second: number) => `2026-07-01T00:00:${String(second).padStart(2, '0')}.0000000Z`
  return messages.map((message, second) => (message === undefined ? '' : `${time(second)} ${JSON.stringify(message)}`)).join('\n') + '\n'
}

function disconnectAt(second: number, fields: object = {}) {
  const localTimestamp = Object.assign(new Date(Date.parse(normalizedOptions().from) + second * 1000), { μs: 0 })
  return { type: 'disconnect', exchange: 'binance', localTimestamp, symbols: undefined, ...fields }
}

function resetAwareNormalizer(name: string, instances: Map<string, number>) {
  return ((exchange: string) => {
    const instance = (instances.get(name) ?? 0) + 1
    instances.set(name, instance)

    return {
      canHandle: () => true,
      getFilters: () => [{ channel: 'trade' }],
      *map(message: { sequence: number }, localTimestamp: Date) {
        yield normalizedMessage(exchange, `${name}-${instance}-${message.sequence}`, localTimestamp)
      }
    }
  }) as any
}

function normalizedMessage(exchange: string, id: string, localTimestamp: Date) {
  return {
    type: 'trade',
    symbol: 'BTCUSDT',
    exchange,
    id,
    price: 1,
    amount: 1,
    side: 'buy',
    timestamp: localTimestamp,
    localTimestamp
  }
}
