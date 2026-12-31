import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { after, before, test, type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { deflateRawSync, gzipSync } from 'node:zlib'
import { type WebSocket, WebSocketServer } from 'ws'
import {
  createRealTimeFeed,
  type Exchange,
  EXCHANGES,
  normalizeBookChanges,
  normalizeBookTickers,
  normalizeDerivativeTickers,
  normalizeLiquidations,
  normalizeOptionsSummary,
  normalizeTrades,
  stream,
  streamNormalized
} from '../dist/index.js'
import { MexcFuturesRealTimeFeed } from '../dist/realtimefeeds/mexcfutures.js'
import { assert } from './assertions.ts'
import { bytesField, message, stringField, varintField } from './helpers/protobuf.ts'

const NORMALIZERS = [
  normalizeTrades,
  normalizeBookChanges,
  normalizeBookTickers,
  normalizeDerivativeTickers,
  normalizeOptionsSummary,
  normalizeLiquidations
]

let server: WebSocketServer
let serverURL: string

before(async () => {
  process.env.BITVAVO_API_KEY = process.env.BITVAVO_API_SECRET = 'test'
  server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  serverURL = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(() => server.close())

// Exchanges that are not listed get BTCUSDT and ETHUSDT.
const SYMBOLS: { [exchange in Exchange]?: string[] } = {
  'gate-io-futures': ['BTC_USDT', 'ETH_USD', 'BTC_USD1', 'BTC_USDT_20261225'],
  'okex-futures': ['BTC-USD-261225', 'ETH-USD-261225'],
  'okex-swap': ['BTC-USDT-SWAP', 'ETH-USDT-SWAP'],
  'okex-options': ['BTC-USD-261225-100000-C', 'ETH-USD-261225-5000-P'],
  'binance-european-options': ['BTC-261225-100000-C', 'ETH-261225-5000-P'],
  bybit: ['BTCUSDT', 'ETHUSD'],
  'bitget-futures': ['BTCUSDT', 'ETHPERP']
}
// Channels with subscription rules of their own that no normalizer asks for.
const MORE_CHANNELS: { [exchange in Exchange]?: string[] } = {
  bybit: ['orderbook.full'],
  coinbase: ['full_snapshot', 'open', 'l2update', 'ticker', 'status']
}

test('subscribes to the channels and symbols of every exchange', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28) })
  const connections = (exchange: Exchange, feed: any): string[] => {
    if (feed._getRealTimeFeeds !== undefined) {
      return [...feed._getRealTimeFeeds(exchange, feed._filters)].flatMap((part) => connections(exchange, part))
    }
    if (feed.mapToSubscribeMessages === undefined) return [`polls ${feed.constructor.name}`]
    const messages: unknown[] = feed.mapToSubscribeMessages(feed._filters)
    // Request ids of KuCoin and Bithumb are random.
    return [feed.wssURL, ...messages.map((value) => JSON.stringify(value).replace(/"[0-9a-f-]{36,}"/, '"random"'))]
  }
  const lines: string[] = []
  for (const exchange of EXCHANGES) {
    if (!isSupported(() => createRealTimeFeed(exchange, [], 0))) continue
    const symbols = SYMBOLS[exchange] ?? ['BTCUSDT', 'ETHUSDT']
    const normalizers = NORMALIZERS.filter((normalizer) => isSupported(() => normalizer.getLatest(exchange as never)))
    const filters = normalizers.flatMap((normalizer) => normalizer.getLatest(exchange as never).getFilters(symbols))
    lines.push('', exchange, ...connections(exchange, createRealTimeFeed(exchange, filters, 0)))
    if (MORE_CHANNELS[exchange] !== undefined) {
      const more = MORE_CHANNELS[exchange].map((channel) => ({ channel, symbols }))
      lines.push(...connections(exchange, createRealTimeFeed(exchange, more, 0)))
    }
  }
  t.assert.snapshot(lines.join('\n'), { serializers: [String] })
})

type Message = (symbol: string, first: number, last: number) => unknown

// Book updates with ids from `first` to `last`, and snapshots, which may restart from a lower id. Only fields that the feed reads.
// The number says how many ids one update covers: exchanges that send a single id cannot cover more than one.
const BOOKS: [exchange: Exchange, channel: string, idsPerUpdate: number, update: Message, snapshot?: Message][] = [
  ['aster', 'depth', 3, (s, first, last) => ({ stream: s, data: { e: 'depthUpdate', pu: first - 1, u: last } })],
  ['backpack', 'depth', 3, (s, U, u) => ({ stream: `depth.${s}`, data: { s, U, u } })],
  ['binance', 'depth', 3, (s, U, u) => ({ stream: s, data: { e: 'depthUpdate', U, u } })],
  [
    'bingx',
    'incrDepth',
    1,
    (s, _, id) => gzipSync(JSON.stringify({ dataType: `${s}@incrDepth`, data: { action: 'update', lastUpdateId: id } })),
    (s, id) => gzipSync(JSON.stringify({ dataType: `${s}@incrDepth`, data: { action: 'all', lastUpdateId: id } }))
  ],
  [
    'bitget',
    'books',
    3,
    (s, first, last) => ({ arg: { topic: 'books', symbol: s }, action: 'update', data: [{ pseq: first - 1, seq: last }] }),
    (s, id) => ({ arg: { topic: 'books', symbol: s }, action: 'update', data: [{ pseq: 0, seq: id }] })
  ],
  ['bitvavo', 'book', 3, (s, first, last) => ({ event: 'book', market: s, startMdSeqNo: first, endMdSeqNo: last })],
  [
    'bybit',
    'orderbook.50',
    1,
    (s, _, id) => ({ topic: `orderbook.50.${s}`, type: 'delta', data: { s, u: id } }),
    (s, id) => ({ topic: `orderbook.50.${s}`, type: 'snapshot', data: { s, u: id } })
  ],
  ['bybit', 'orderbook.full', 1, (s, _, id) => ({ topic: 'orderbook.full.linear', type: 'delta', data: { s, u: id } })],
  ['coinbase', 'open', 1, (s, _, id) => ({ type: 'open', product_id: s, sequence: id })],
  ['cryptofacilities', 'book', 1, (s, _, id) => ({ feed: 'book', product_id: s, seq: id })],
  [
    'delta',
    'ob_updates',
    1,
    (s, _, id) => ({ type: 'ob_updates', sy: s, action: 'update', seq: id }),
    (s, id) => ({ type: 'ob_updates', sy: s, action: 'snapshot', seq: id })
  ],
  [
    'deribit',
    'book',
    3,
    (s, first, last) => ({ params: { channel: `book.${s}`, data: { instrument_name: s, prev_change_id: first - 1, change_id: last } } }),
    (s, id) => ({ params: { channel: `book.${s}`, data: { type: 'snapshot', instrument_name: s, change_id: id } } })
  ],
  [
    'gate-io',
    'obu',
    3,
    (s, U, u) => ({ channel: 'spot.obu', event: 'update', result: { s, U, u } }),
    (s, id) => ({ channel: 'spot.obu', event: 'update', result: { s, u: id, full: true } })
  ],
  [
    'gate-io-futures',
    'obu',
    3,
    (s, U, u) => ({ channel: 'futures.obu', event: 'update', result: { s, U, u } }),
    (s, id) => ({ channel: 'futures.obu', event: 'all', result: { s, U: id, u: id, full: true } })
  ],
  ['gemini', 'depth', 3, (s, U, u) => ({ e: 'depthUpdate', s, U, u })],
  [
    'hitbtc',
    'updateOrderbook',
    1,
    (s, _, id) => ({ method: 'updateOrderbook', params: { symbol: s, sequence: id } }),
    (s, id) => ({ method: 'snapshotOrderbook', params: { symbol: s, sequence: id } })
  ],
  ['huobi', 'mbp', 3, (s, first, last) => gzipSync(JSON.stringify({ ch: `${s}.mbp.400`, tick: { prevSeqNum: first - 1, seqNum: last } }))],
  [
    'huobi-dm-swap',
    'depth',
    1,
    (s, _, id) => gzipSync(JSON.stringify({ ch: `${s}.high_freq`, tick: { event: 'update', version: id } })),
    (s, id) => gzipSync(JSON.stringify({ ch: `${s}.high_freq`, tick: { event: 'snapshot', version: id } }))
  ],
  [
    'kucoin',
    'market/level2',
    3,
    (s, first, last) => ({ subject: 'trade.l2update', data: { symbol: s, sequenceStart: first, sequenceEnd: last } })
  ],
  ['kucoin-futures', 'contractMarket/level2', 1, (s, _, id) => ({ subject: 'level2', topic: `level2:${s}`, data: { sequence: id } })],
  [
    'lighter',
    'order_book',
    3,
    (s, first, last) => ({ type: 'update/order_book', channel: s, order_book: { begin_nonce: first - 1, nonce: last } }),
    (s, id) => ({ type: 'subscribed/order_book', channel: s, order_book: { begin_nonce: 1, nonce: id } })
  ],
  [
    'mexc',
    'spot@public.aggre.depth.v3.api.pb@10ms',
    3,
    (s, first, last) =>
      message(
        stringField(1, `spot@public.aggre.depth.v3.api.pb@10ms@${s}`),
        stringField(3, s),
        bytesField(313, message(stringField(4, String(first)), stringField(5, String(last))))
      )
  ],
  [
    'mexc-futures',
    'push.depth',
    3,
    (s, first, last) =>
      message(stringField(1, s), stringField(2, 'push.depth'), bytesField(2016, message(varintField(3, first), varintField(4, last))))
  ],
  [
    'okex',
    'books',
    3,
    (instId, first, last) => ({
      arg: { channel: 'books', instId },
      action: 'update',
      data: [
        { prevSeqId: first - 1, seqId: first },
        { prevSeqId: first, seqId: last }
      ]
    }),
    (instId, id) => ({ arg: { channel: 'books', instId }, action: 'snapshot', data: [{ prevSeqId: -1, seqId: id }] })
  ],
  [
    'poloniex',
    'book_lv2',
    3,
    (symbol, first, last) => ({ channel: 'book_lv2', action: 'update', data: [{ symbol, lastId: first - 1, id: last }] }),
    // The first update after a snapshot may start before it.
    (symbol, id) => ({ channel: 'book_lv2', action: 'snapshot', data: [{ symbol, lastId: id, id: id + 1 }] })
  ],
  [
    'whitebit',
    'depth',
    3,
    (s, first, last) => ({ method: 'depth_update', params: [false, { past_update_id: first - 1, update_id: last }, s] }),
    (s, id) => ({ method: 'depth_update', params: [true, { update_id: id }, s] })
  ],
  ['woo-x', 'orderbookupdate', 3, (s, first, last) => ({ topic: `orderbookupdate@${s}`, data: { s, prevTs: first - 1, ts: last } })]
]

for (const [exchange, channel, idsPerUpdate, update, snapshot] of BOOKS) {
  test(`reconnects ${exchange} ${channel} after a missing update and not before`, { timeout: 10_000 }, async (t) => {
    const updateFrom = (symbol: string, first: number) => update(symbol, first, first + idsPerUpdate - 1)
    const next = 11 + idsPerUpdate
    const messages = [
      ...(snapshot === undefined ? [] : [snapshot('BTC_USDT', 10, 10), snapshot('ETH_USDT', 100, 100)]),
      updateFrom('BTC_USDT', 11),
      updateFrom('ETH_USDT', 101),
      updateFrom('BTC_USDT', next),
      updateFrom('BTC_USDT', next),
      ...(snapshot === undefined ? [] : [snapshot('BTC_USDT', next - 7, next - 7), updateFrom('BTC_USDT', next - 6)])
    ]
    const missing = (snapshot === undefined ? next : next - 6) + idsPerUpdate
    const errors: string[] = []
    serve(t, exchange, [...messages, updateFrom('BTC_USDT', missing + 1)])

    let received = 0
    const filters = [{ channel, symbols: ['BTC_USDT', 'ETH_USDT'] }]
    for await (const entry of stream({
      exchange,
      filters,
      withDisconnects: true,
      onError: (error: Error) => errors.push(error.name)
    } as never)) {
      if (entry === undefined) break
      if (entry.message.event !== 'authenticate') received++
    }
    assert.deepStrictEqual([received, errors], [messages.length, ['SequenceGapError']])
  })
}

test('reconnects Gate.io futures when an update comes before the snapshot', { timeout: 10_000 }, async (t) => {
  const errors: string[] = []
  serve(t, 'gate-io-futures', [{ channel: 'futures.obu', event: 'update', result: { s: 'BTC_USDT', U: 1, u: 2 } }])
  const filters = [{ channel: 'obu' as const, symbols: ['BTC_USDT'] }]
  const messages = stream({ exchange: 'gate-io-futures', filters, withDisconnects: true, onError: ({ message }) => errors.push(message) })
  assert.strictEqual((await messages.next()).value, undefined)
  await messages.return?.()
  assert.deepStrictEqual(errors, ['Gate.io OBU snapshot required for BTC_USDT'])
})

const updateOf = (exchange: Exchange) => BOOKS.find(([name]) => name === exchange)![3]
for (const [exchange, channel, snapshotChannel, response, snapshotId] of [
  ['kucoin', 'market/level2', 'market/level2Snapshot', (id) => ({ data: { sequence: String(id) } }), (m) => m.data.sequence],
  [
    'kucoin-futures',
    'contractMarket/level2',
    'contractMarket/level2Snapshot',
    (id) => ({ data: { sequence: id } }),
    (m) => m.data.sequence
  ],
  [
    'mexc',
    'spot@public.aggre.depth.v3.api.pb@10ms',
    'spot@public.aggre.depth.snapshot.v3.api.pb@10ms',
    (id) => ({ lastUpdateId: id, bids: [], asks: [], timestamp: 1 }),
    (m) => m.publicAggreDepthsSnapshot.lastUpdateId
  ],
  [
    'mexc-futures',
    'push.depth',
    'push.depth.snapshot',
    (id) => ({ success: true, code: 0, data: { version: id, bids: [], asks: [] } }),
    (m) => m.data.version
  ]
] as [Exchange, string, string, (id: number) => unknown, (message: any) => unknown][]) {
  test(`asks ${exchange} for another snapshot when updates are missing after the first one`, { timeout: 10_000 }, async (t) => {
    let requests = 0
    // The first update has id 100, so a snapshot with id 98 misses update 99.
    serve(t, exchange, [updateOf(exchange)('BTC_USDT', 100, 100), { type: 'ack' }], () => response(++requests === 1 ? 98 : 99))
    const filters = [channel, snapshotChannel].map((name) => ({ channel: name, symbols: ['BTC_USDT'] }))
    for await (const { message } of stream({ exchange, filters } as never) as AsyncIterable<any>) {
      if (message.generated !== true) continue
      assert.deepStrictEqual([requests, Number(snapshotId(message))], [2, 99])
      break
    }
  })
}

// A recorded MEXC Futures frame, and a MEXC Spot frame made from the fields of its schema.
const MEXC_FUTURES_TRADE = 'CghCVENfVVNEVBIJcHVzaC5kZWFsGIvXx5ihNKp9JQoFNTgzMDASAjEzGAIgAygBMIXXx5ihNDjswJn4P0CF18eYoTQ='
const MEXC_TRADE = message(
  stringField(1, 'spot@public.aggre.deals.v3.api.pb@10ms@BTCUSDT'),
  stringField(3, 'BTCUSDT'),
  bytesField(
    314,
    bytesField(
      1,
      message(stringField(1, '100.1'), stringField(2, '0.2'), varintField(3, 1), varintField(4, 1795616271237), stringField(5, 'spot-id'))
    )
  )
)
for (const [exchange, symbol, frame, expected] of [
  ['mexc', 'BTCUSDT', MEXC_TRADE, ['spot-id', 'buy', 100.1, 0.2, 1795616271237]],
  ['mexc-futures', 'BTC_USDT', Buffer.from(MEXC_FUTURES_TRADE, 'base64'), ['17163509868', 'sell', 58300, 13, 1795616271237]]
] as const) {
  test(`reads a binary ${exchange} trade`, { timeout: 10_000 }, async (t) => {
    serve(t, exchange, [frame])
    const trades = streamNormalized({ exchange, symbols: [symbol] }, normalizeTrades)
    const trade = (await trades.next()).value
    await trades.return?.()
    assert.deepStrictEqual([trade.id, trade.side, trade.price, trade.amount, trade.timestamp.valueOf()], expected)
  })
}

test('reads compressed Hyperliquid book updates', { timeout: 10_000 }, async (t) => {
  const update = { c: 'BTC', t: 1795616271237, l: [[], []], r: [[], []] }
  serve(t, 'hyperliquid', [{ channel: 'l2', data: { c: deflateRawSync(JSON.stringify(update)).toString('base64') } }])
  const messages = stream({ exchange: 'hyperliquid', filters: [{ channel: 'l2', symbols: ['BTC'] }] })
  const { value } = await messages.next()
  await messages.return?.()
  assert.deepStrictEqual(value!.message, { channel: 'l2', data: { u: update } })
})

test('a stream that cannot start lets other work run before it tries again', async () => {
  let errors = 0
  const onError = () => {
    if (++errors === 100) throw new Error('tried 100 times without a pause')
  }
  const messages = streamNormalized({ exchange: 'whitebit', onError }, normalizeTrades)
  await Promise.race([messages.next(), setImmediate()])
  await messages.return?.()
  assert.ok(errors > 0)
})

// Sends the messages on the first connection and closes it, unless REST snapshots are expected later.
function serve(t: TestContext, exchange: Exchange, messages: unknown[], restSnapshot?: () => unknown) {
  const variable = `WSS_URL_${exchange.toUpperCase().replaceAll('-', '_')}`
  process.env[variable] = serverURL
  // These feeds do not read the variable.
  t.mock.method(MexcFuturesRealTimeFeed.prototype as any, 'getWebSocketUrl', async () => serverURL)
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    Response.json(url.endsWith('bullet-public') ? { data: { token: '', instanceServers: [{ endpoint: serverURL }] } } : restSnapshot?.())
  )

  const onConnection = (socket: WebSocket) => {
    const send = (value: unknown) => socket.send(Buffer.isBuffer(value) ? value : JSON.stringify(value))
    if (exchange === 'bitvavo') send({ event: 'authenticate', authenticated: true })
    messages.forEach(send)
    if (restSnapshot === undefined) {
      socket.close()
      return
    }
    // The feed returns a REST snapshot only together with the next WebSocket message, so keep them coming.
    const confirming = setInterval(() => send({ type: 'ack' }), 5)
    socket.on('close', () => clearInterval(confirming))
  }
  server.on('connection', onConnection)
  t.after(() => {
    server.off('connection', onConnection)
    delete process.env[variable]
  })
}

function isSupported(create: () => unknown) {
  try {
    create()
    return true
  } catch (error) {
    if (error instanceof Error && error.message.includes('not supported')) return false
    throw error
  }
}
