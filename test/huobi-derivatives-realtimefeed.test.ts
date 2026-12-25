import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { stream, SequenceGapError } from '../dist/index.js'
import { assert } from './assertions.ts'
import { createTestWebSocketServer } from './helpers/websocket.ts'

function book(version: number, event = 'update', symbol = 'BTC-USD', empty = false) {
  return {
    ch: `market.${symbol}.depth.size_150.high_freq`,
    ts: 1793966400000,
    tick: { version, event, bids: empty ? [] : [[100, version + 1]], asks: [] }
  }
}
function send(socket: { send(data: Buffer): void }, messages: unknown[]) {
  for (const message of messages) socket.send(gzipSync(JSON.stringify(message)))
}

test('huobi-dm native continuity, resets and isolation', { timeout: 10000 }, async () => {
  const symbol = 'BTC_CQ'
  const other = 'ETH_CQ'
  const valid = [
    { status: 'ok', subbed: `market.${symbol}.depth.size_150.high_freq` },
    book(100, 'update', symbol), // The first message can establish the baseline.
    book(101, 'update', symbol, true), // Even an empty delta advances the chain.
    book(500, 'snapshot', other),
    { ch: `market.${symbol}.bbo`, tick: { version: 999999 } },
    { ch: `market.${symbol}.depth.step0`, tick: { version: 999999, event: 'snapshot' } },
    book(102, 'update', symbol),
    book(0, 'snapshot', symbol),
    book(1, 'update', symbol),
    book(501, 'update', other)
  ]
  const gap = book(3, 'update', symbol),
    errors: Error[] = []
  const { server, cleanup } = await createTestWebSocketServer('huobi-dm')
  server.on('connection', (socket) =>
    socket.once('message', (data) => {
      const subscription = JSON.parse(data.toString())
      assert.strictEqual(subscription.sub, `market.${symbol}.depth.size_150.high_freq`)
      assert.strictEqual(subscription.data_type, 'incremental')
      send(socket, [...valid, gap])
    })
  )
  const feed = stream({
    exchange: 'huobi-dm',
    filters: [{ channel: 'depth', symbols: [symbol, other] }],
    timeoutIntervalMS: 0,
    withDisconnects: true,
    onError: (error) => errors.push(error)
  })
  try {
    for (const message of valid) assert.deepStrictEqual((await feed.next()).value?.message, message)
    assert.strictEqual((await feed.next()).value, undefined)
    assert.strictEqual(errors.length, 1)
    assert.ok(errors[0] instanceof SequenceGapError)
    assert.strictEqual(errors[0].exchange, 'huobi-dm')
    assert.strictEqual(errors[0].key, gap.ch)
    assert.strictEqual(errors[0].expectedPreviousSequence, 1)
    assert.strictEqual(errors[0].previousSequence, 2)
    assert.strictEqual(errors[0].sequence, 3)
  } finally {
    await feed.return?.()
    await cleanup()
  }
})

for (const [exchange, symbol] of [
  ['huobi-dm-swap', 'BTC-USD'],
  ['huobi-dm-linear-swap', 'BTC-USDT']
] as const) {
  test(`${exchange} subscribes incrementally and detects depth gaps`, { timeout: 10000 }, async () => {
    const valid = [book(100, 'snapshot', symbol), book(101, 'update', symbol)]
    const gap = book(103, 'update', symbol),
      errors: Error[] = []
    const { server, cleanup } = await createTestWebSocketServer(exchange)
    server.on('connection', (socket) =>
      socket.once('message', (data) => {
        const subscription = JSON.parse(data.toString())
        assert.strictEqual(subscription.sub, `market.${symbol}.depth.size_150.high_freq`)
        assert.strictEqual(subscription.data_type, 'incremental')
        send(socket, [...valid, gap])
      })
    )
    const feed = stream({
      exchange,
      filters: [{ channel: 'depth', symbols: [symbol] }],
      timeoutIntervalMS: 0,
      withDisconnects: true,
      onError: (error) => errors.push(error)
    })
    try {
      for (const message of valid) assert.deepStrictEqual((await feed.next()).value?.message, message)
      assert.strictEqual((await feed.next()).value, undefined)
      assert.strictEqual(errors.length, 1)
      assert.ok(errors[0] instanceof SequenceGapError)
      assert.strictEqual(errors[0].exchange, exchange)
      assert.strictEqual(errors[0].key, gap.ch)
    } finally {
      await feed.return?.()
      await cleanup()
    }
  })
}
