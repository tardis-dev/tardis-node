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

test('Hyperliquid drops diffs until the scoped book recovers, preserves its sibling and resets both after an empty line', async (context) => {
  const snapshot = (coin: string) => ({ channel: 'l2', data: { s: { coin, time: 1000, levels: [[{ px: '4.5', sz: '20', n: 1 }], []] } } })
  const diff = (c: string) => ({ channel: 'l2', data: { u: { c, t: 1001, l: [[{ p: '4.5', s: '18' }], []], r: [[], []] } } })
  await serve(context, [
    snapshot('kPEPE'),
    snapshot('xyz:TSLA'),
    gap(['l2'], ['kPEPE'], reason),
    diff('kPEPE'),
    diff('xyz:TSLA'),
    snapshot('kPEPE'),
    diff('kPEPE'),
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

test('OKX clears a shared index and only its dependent pending tickers', async (context) => {
  const tick = (channel: string, instId: string, fields: object) => ({
    arg: { channel, instId },
    data: [{ instId, ts: '1797206400001', ...fields }]
  })
  const symbols = ['BTC-USD-261225', 'BTC-USD-270326', 'ETH-USD-261225']
  await serve(context, [
    tick('index-tickers', 'BTC-USD', { idxPx: '100' }),
    tick('index-tickers', 'ETH-USD', { idxPx: '10' }),
    ...symbols.map((id) => tick('tickers', id, { last: '11' })),
    gap(['index-tickers'], ['BTC-USD']),
    ...symbols.map((id) => tick('mark-price', id, { markPx: '12' })),
    gap(['tickers'], [symbols[2]]),
    tick('mark-price', symbols[2], { markPx: '12' })
  ])
  for (const requested of [symbols, undefined]) {
    const messages = await Array.fromAsync(
      replayNormalized({ ...range, exchange: 'okex-futures', symbols: requested, withDisconnectMessages: true }, normalizeDerivativeTickers)
    )
    assert.deepStrictEqual(
      messages.map((m) => (m.type === 'disconnect' ? [m.symbols, m.dataTypes] : [m.symbol, m.lastPrice, m.indexPrice])),
      [
        [symbols[0], 11, 100],
        [symbols[1], 11, 100],
        [symbols[2], 11, 10],
        [symbols.slice(0, 2), ['derivative_ticker']],
        [symbols[0], undefined, undefined],
        [symbols[1], undefined, undefined],
        [symbols[2], 11, 10],
        [[symbols[2]], ['derivative_ticker']],
        [symbols[2], undefined, 10]
      ]
    )
  }
})

test('BitMEX retains price lookups for unaffected symbols across a partial reconnect', async (context) => {
  const level = (symbol: string, id: number, price?: number) => ({ symbol, id, price, side: 'Buy', size: 2 })
  await serve(context, [
    { table: 'orderBookL2', action: 'partial', data: [level('XBTUSD', 1, 9800), level('ETHUSD', 2, 235)] },
    gap(['orderBookL2'], ['XBTUSD']),
    { table: 'orderBookL2', action: 'update', data: [level('XBTUSD', 1)] },
    { table: 'orderBookL2', action: 'update', data: [level('ETHUSD', 2)] }
  ])
  const output = await Array.fromAsync(replayNormalized({ ...range, exchange: 'bitmex' }, normalizeBookChanges))
  assert.deepStrictEqual(
    output.map((book) => [book.symbol, book.isSnapshot, book.bids[0].price]),
    [
      ['XBTUSD', true, 9800],
      ['ETHUSD', true, 235],
      ['ETHUSD', false, 235]
    ]
  )
})

test('Bitfinex forgets only the disconnected channel id when raw symbols include the trading prefix', async (context) => {
  const subscribed = (chanId: number, pair: string) => ({ event: 'subscribed', channel: 'trades', chanId, pair })
  const trade = (id: number) => [id, 'te', [382489563, 1564617600709, 0.00705845, 10087.98969503], 18, 1564617600784]
  await serve(context, [subscribed(1, 'BTCUSD'), subscribed(2, 'ETHUSD'), gap(['trades'], ['tBTCUSD']), trade(1), trade(2)])
  const output = await Array.fromAsync(replayNormalized({ ...range, exchange: 'bitfinex', withDisconnectMessages: true }, normalizeTrades))
  assert.deepStrictEqual(
    output.map((m) => (m.type === 'disconnect' ? m.symbols : m.symbol)),
    [['BTCUSD'], 'ETHUSD']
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
