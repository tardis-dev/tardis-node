import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { gzipSync } from 'node:zlib'
import {
  EXCHANGES,
  EXCHANGE_CHANNELS_INFO,
  compute,
  computeBookSnapshots,
  computeTradeBars,
  init,
  replay,
  replayNormalized,
  normalizeBookChanges,
  normalizeBookTickers,
  normalizeTrades,
  normalizeDerivativeTickers,
  normalizeLiquidations,
  normalizeOptionsSummary,
  type DisconnectReason,
  type DisconnectScope,
  type MapperFactory,
  type ScopedDisconnectMessage
} from '../dist/index.js'
import { assert } from './assertions.ts'

const range = { from: '2026-12-14T00:00:00Z', to: '2026-12-14T00:01:00Z' }
const time = (second: number) => `2026-12-14T00:00:${String(second).padStart(2, '0')}.3020500Z`
const reason: DisconnectReason = 'sequence_gap'

function gap(channels: string[], symbols?: string[], reason?: string): ScopedDisconnectMessage {
  return { tardisType: 'disconnect', ...(reason && { reason }), scope: [symbols ? { channels, symbols } : { channels }] }
}

async function serve(context: TestContext, messages: unknown[]) {
  const cacheDir = mkdtempSync(join(tmpdir(), 'tardis-node-disconnect-'))
  const body = gzipSync(
    messages.map((message, i) => (message === undefined ? '' : time(i) + ' ' + JSON.stringify(message))).join('\n') + '\n'
  )
  const server = createServer((_, response) => response.writeHead(200, { 'Content-Encoding': 'gzip', 'X-Slice-Size': 1 }).end(body))
  context.after(async () => {
    init()
    await server[Symbol.asyncDispose]()
    rmSync(cacheDir, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  init({ endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, cacheDir })
}

test('replay keeps scoped markers separate from empty lines only when requested, including raw buffers', async (context) => {
  const marker = gap(['trades-all'], ['INJ-USDT-SWAP'], reason)
  const noReason = gap(['trades'], ['MANTA_USDT'])
  const trade = { arg: { channel: 'trades-all' }, data: [{ instId: 'INJ-USDT-SWAP', px: '18.3', sz: '1' }] }
  await serve(context, [marker, undefined, undefined, noReason, undefined, trade])
  const options = { ...range, exchange: 'okex-swap' as const, filters: [] }
  for (const skipDecoding of [true, false]) {
    const market = await Array.fromAsync(replay({ ...options, skipDecoding, withDisconnects: false }))
    assert.deepStrictEqual(
      market.map(({ message }) => message),
      [skipDecoding ? Buffer.from(JSON.stringify(trade)) : trade]
    )
    const output = await Array.fromAsync(replay({ ...options, skipDecoding, withDisconnects: true, withMicroseconds: true }))
    assert.deepStrictEqual(
      output.map((line) => line?.message),
      [marker, undefined, noReason, undefined, trade].map((value) => (skipDecoding && value ? Buffer.from(JSON.stringify(value)) : value))
    )
    if (skipDecoding) assert.deepStrictEqual(output[0]?.localTimestamp, Buffer.from(time(0)))
    else assert.deepStrictEqual(output[0]?.localTimestamp, Object.assign(new Date(time(0)), { μs: 50 }))
  }
})

test('filters scopes before the first message and preserves the raw channel vocabulary and optional reason', async (context) => {
  await serve(context, [
    {
      tardisType: 'disconnect',
      reason: 'future_reason',
      scope: [{ channels: ['trade', 'depth'], symbols: ['ethusdt', 'btcusdt'] }, { channels: ['bookTicker'] }]
    },
    gap(['trade'], ['btcusdt']),
    gap(['depth']),
    gap(['trade'])
  ])
  const options = { ...range, exchange: 'binance' as const, symbols: ['ETHUSDT'], withDisconnectMessages: true as const }
  const messages = await Array.fromAsync(replayNormalized(options, normalizeTrades))
  assert.deepStrictEqual(messages, [
    {
      type: 'disconnect',
      exchange: 'binance',
      localTimestamp: Object.assign(new Date(time(0)), { μs: 50 }),
      symbols: ['ETHUSDT'],
      reason: 'future_reason',
      scope: [{ channels: ['trade'], symbols: ['ethusdt'] }],
      dataTypes: ['trade']
    },
    {
      type: 'disconnect',
      exchange: 'binance',
      localTimestamp: Object.assign(new Date('2026-12-14T00:00:03.302Z'), { μs: 50 }),
      symbols: undefined,
      scope: [{ channels: ['trade'] }],
      dataTypes: ['trade']
    }
  ])
})

test('Hyperliquid preserves sibling books across a scoped disconnect and resets all books on an empty line', async (context) => {
  const snapshot = (coin: string, px = '4.5') => ({
    channel: 'l2',
    data: { s: { coin, time: 1000, levels: [[{ px, sz: '20', n: 1 }], []] } }
  })
  const diff = (c: string, px = '4.5') => ({ channel: 'l2', data: { u: { c, t: 1001, l: [[{ p: px, s: '18' }], []], r: [[], []] } } })
  await serve(context, [
    snapshot('kPEPE'),
    snapshot('xyz:TSLA'),
    gap(['l2'], ['kPEPE'], reason),
    diff('xyz:TSLA'),
    snapshot('kPEPE', '5.0'),
    diff('kPEPE', '5.0'),
    undefined,
    undefined,
    diff('kPEPE'),
    diff('xyz:TSLA')
  ])
  for (const withDisconnectMessages of [false, true]) {
    const messages = await Array.fromAsync(
      replayNormalized(
        { ...range, exchange: 'hyperliquid', symbols: ['KPEPE', 'XYZ:TSLA'], withDisconnectMessages },
        normalizeBookChanges,
        normalizeTrades
      )
    )
    const market = messages.filter((m) => m.type === 'book_change')
    assert.deepStrictEqual(
      market.map((m) => [m.symbol, m.isSnapshot]),
      [
        ['KPEPE', true],
        ['XYZ:TSLA', true],
        ['XYZ:TSLA', false],
        ['KPEPE', true],
        ['KPEPE', false]
      ]
    )
    assert.deepStrictEqual(
      messages.filter((m) => m.type === 'disconnect'),
      withDisconnectMessages
        ? [
            {
              type: 'disconnect',
              exchange: 'hyperliquid',
              localTimestamp: Object.assign(new Date('2026-12-14T00:00:02.302Z'), { μs: 50 }),
              symbols: ['KPEPE'],
              dataTypes: ['book_change'],
              scope: [{ channels: ['l2'], symbols: ['kPEPE'] }],
              reason
            },
            { type: 'disconnect', exchange: 'hyperliquid', localTimestamp: market.at(-1)!.localTimestamp, symbols: undefined }
          ]
        : []
    )
  }
})

test('Huobi spot mbp buffers pre-snapshot updates after a scoped disconnect while preserving sibling symbols', async (context) => {
  const snapshot = (symbol: string, seqNum: number, price: number) => ({
    rep: `market.${symbol}.mbp.150`,
    ts: 1797206400000 + seqNum,
    data: { seqNum, bids: [[price, 1]], asks: [] }
  })
  const update = (symbol: string, prevSeqNum: number, seqNum: number, price: number) => ({
    ch: `market.${symbol}.mbp.150`,
    ts: 1797206400000 + seqNum,
    tick: { prevSeqNum, seqNum, bids: [[price, 2]], asks: [] }
  })
  await serve(context, [
    snapshot('btcusdt', 10, 100),
    snapshot('ethusdt', 10, 50),
    gap(['mbp'], ['btcusdt'], reason),
    update('btcusdt', 19, 20, 105),
    update('ethusdt', 10, 11, 51),
    snapshot('btcusdt', 20, 105),
    update('btcusdt', 20, 21, 106)
  ])

  const output = await Array.fromAsync(
    replayNormalized({ ...range, exchange: 'huobi', symbols: ['BTCUSDT', 'ETHUSDT'] }, normalizeBookChanges)
  )
  assert.deepStrictEqual(
    output.map((m) => [m.symbol, m.isSnapshot, m.bids[0].price]),
    [
      ['BTCUSDT', true, 100],
      ['ETHUSDT', true, 50],
      ['ETHUSDT', false, 51],
      ['BTCUSDT', true, 105],
      ['BTCUSDT', false, 106]
    ]
  )
})

test('Binance accepts a new REST depth snapshot after a scoped disconnect while preserving sibling symbols', async (context) => {
  const snapshot = (symbol: string, lastUpdateId: number, price: string) => ({
    stream: `${symbol}@depthSnapshot`,
    generated: true,
    data: { lastUpdateId, bids: [[price, '1']], asks: [] }
  })
  const update = (symbol: string, U: number, u: number, price: string) => ({
    stream: `${symbol}@depth`,
    data: { e: 'depthUpdate', E: 1797206400000 + u, s: symbol.toUpperCase(), U, u, b: [[price, '2']], a: [] }
  })
  await serve(context, [
    snapshot('btcusdt', 10, '100'),
    snapshot('ethusdt', 10, '50'),
    gap(['depth'], ['btcusdt'], reason),
    update('ethusdt', 11, 11, '51'),
    snapshot('btcusdt', 20, '105'),
    update('btcusdt', 21, 21, '106')
  ])

  const output = await Array.fromAsync(
    replayNormalized({ ...range, exchange: 'binance', symbols: ['BTCUSDT', 'ETHUSDT'] }, normalizeBookChanges)
  )
  assert.deepStrictEqual(
    output.map((m) => [m.symbol, m.isSnapshot, m.bids[0].price]),
    [
      ['BTCUSDT', true, 100],
      ['ETHUSDT', true, 50],
      ['ETHUSDT', false, 51],
      ['BTCUSDT', true, 105],
      ['BTCUSDT', false, 106]
    ]
  )
})

test('custom mappers never receive markers as data and only matching instances are replaced or reset', async (context) => {
  await serve(context, [{ id: 1 }, gap(['trade', 'bookTicker'], ['ethusdt']), gap(['trade'], ['btcusdt']), { id: 2 }])
  const custom =
    (channel: 'trade' | 'depth' | 'bookTicker', supportsReset = false): MapperFactory<'binance', any> =>
    () => {
      let count = 0
      return {
        getFilters: (symbols = []) => [{ channel, symbols }],
        canHandle: (message) => {
          assert.equal(message.tardisType, undefined)
          return true
        },
        reset: supportsReset
          ? (scope: readonly DisconnectScope[]) => {
              assert.deepStrictEqual(scope, [{ channels: ['bookTicker'], symbols: ['ethusdt'] }])
              count = 10
            }
          : undefined,
        *map(_message, localTimestamp) {
          yield { type: channel, symbol: 'ETHUSDT', exchange: 'binance', localTimestamp, timestamp: localTimestamp, count: ++count }
        }
      }
    }
  const output = await Array.fromAsync(
    replayNormalized({ ...range, exchange: 'binance', symbols: ['ETHUSDT'] }, custom('trade'), custom('depth'), custom('bookTicker', true))
  )
  assert.deepStrictEqual(
    output.map((m) => m.count),
    [1, 1, 1, 1, 2, 11]
  )
})

test('mixed-scope disconnects split per symbol set so compute preserves unaffected books', async (context) => {
  const snapshot = (coin: string, px: string) => ({
    channel: 'l2',
    data: { s: { coin, time: 1000, levels: [[{ px, sz: '10', n: 1 }], [{ px: '999', sz: '5', n: 1 }]] } }
  })
  const diff = (c: string, t: number, px: string, sz: string) => ({
    channel: 'l2',
    data: { u: { c, t, l: [[{ p: px, s: sz }], []], r: [[], []] } }
  })
  const trade = (coin: string, time: number, px: string) => ({
    channel: 'trades',
    data: [{ coin, side: 'B', px, sz: '1', time, tid: time }]
  })

  await serve(context, [
    snapshot('BTC', '100'),
    snapshot('ETH', '50'),
    trade('ETH', 1000, '50'),
    {
      tardisType: 'disconnect',
      reason: null,
      scope: [
        { channels: ['l2'], symbols: ['BTC'] },
        { channels: ['trades'], symbols: ['ETH'] }
      ]
    },
    diff('ETH', 1002, '50', '12'),
    trade('ETH', 1003, '51'),
    {
      tardisType: 'disconnect',
      scope: [{ channels: ['l2'], symbols: ['BTC'] }, { channels: ['trades'] }]
    },
    diff('ETH', 1004, '50', '15'),
    {
      tardisType: 'disconnect',
      reason: 'connection_error',
      scope: [{ channels: ['l2', 'trades'], symbols: ['BTC'] }]
    }
  ])

  const output = await Array.fromAsync(
    compute(
      replayNormalized(
        { ...range, exchange: 'hyperliquid', symbols: ['BTC', 'ETH'], withDisconnectMessages: true },
        normalizeBookChanges,
        normalizeTrades
      ),
      computeBookSnapshots({ depth: 1, interval: 0 }),
      computeTradeBars({ kind: 'tick', interval: 2 })
    )
  )

  const disconnects = output.filter((m) => m.type === 'disconnect')
  assert.deepStrictEqual(
    disconnects.map(({ symbols, dataTypes, reason }) => ({ symbols, dataTypes, reason })),
    [
      { symbols: ['BTC'], dataTypes: ['book_change'], reason: undefined },
      { symbols: ['ETH'], dataTypes: ['trade'], reason: undefined },
      { symbols: ['BTC'], dataTypes: ['book_change'], reason: undefined },
      { symbols: undefined, dataTypes: ['trade'], reason: undefined },
      { symbols: ['BTC'], dataTypes: ['book_change', 'trade'], reason: 'connection_error' }
    ]
  )
  assert.strictEqual('reason' in disconnects[0], false)

  // ETH book snapshots stay alive across both mixed disconnects; ETH trade bar was reset so 2nd trade does not complete a 2-tick bar.
  const ethSnapshots = output.filter((m) => m.type === 'book_snapshot' && m.symbol === 'ETH')
  assert.strictEqual(ethSnapshots.length, 3)
  assert.deepStrictEqual(
    output.filter((m) => m.type === 'trade_bar'),
    []
  )
})

test('every exchange handles scoped disconnects across its built-in normalizers', async (context) => {
  const channels = [...new Set(Object.values(EXCHANGE_CHANNELS_INFO).flat())]
  await serve(context, [gap(channels, ['BTCUSD']), gap(channels)])
  const factories: MapperFactory<any, any>[] = [
    normalizeTrades,
    normalizeBookChanges,
    normalizeBookTickers,
    normalizeDerivativeTickers,
    normalizeOptionsSummary,
    normalizeLiquidations
  ]
  for (const exchange of EXCHANGES) {
    const supported = factories.filter((factory) => {
      try {
        factory(exchange, new Date(range.from))
        return true
      } catch (error) {
        assert.match(String(error), /not supported/)
        return false
      }
    })
    const messages = await Array.fromAsync(replayNormalized({ ...range, exchange, withDisconnectMessages: true }, ...supported))
    assert.equal(messages.length, 2, exchange)
    for (const message of messages)
      assert.deepStrictEqual(
        message.dataTypes,
        supported.map((f) => f.dataType),
        exchange
      )

    const historical = supported.flatMap((factory) =>
      factory.getSwitchDates!(exchange).map((date) =>
        Object.assign(() => factory(exchange, new Date(date.valueOf() - 1)), { dataType: factory.dataType })
      )
    )
    if (historical.length > 0) {
      const historicalMessages = await Array.fromAsync(
        replayNormalized({ ...range, exchange, withDisconnectMessages: true }, ...historical)
      )
      assert.equal(historicalMessages.length, 2, `${exchange} historical`)
    }
  }
})
