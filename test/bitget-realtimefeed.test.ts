import { test } from 'node:test'
import { stream, SequenceGapError } from '../dist/index.js'
import { assert } from './assertions.ts'
import { createTestWebSocketServer } from './helpers/websocket.ts'

test('bitget spot: sequence validation default', { timeout: 10000 }, async () => {
  const book = (seq: number, pseq: number, action = 'update', topic = 'books') => ({
    arg: { instType: 'spot', topic, symbol: 'BTCUSDT' },
    action,
    data: [{ seq, pseq, a: [], b: [['100', '1']], checksum: 0, ts: '1793786400000' }],
    ts: 1793786400000
  })
  const errors: Error[] = []
  const valid = [
    book(100, 0, 'snapshot'),
    // The first update can span the snapshot's sequence; only update-to-update links are checked.
    book(110, 90),
    book(120, 110),
    book(500, 0, 'snapshot', 'books1'),
    book(800, 0, 'snapshot', 'books1'),
    book(1, 0),
    book(2, 1)
  ]
  const gap = book(4, 3)
  const { server, cleanup } = await createTestWebSocketServer('bitget')
  server.on('connection', (socket) => {
    socket.on('message', (bytes) => {
      const subscription = JSON.parse(bytes.toString())
      assert.deepStrictEqual(subscription, { op: 'subscribe', args: [{ instType: 'spot', topic: 'books', symbol: 'BTCUSDT' }] })
      for (const message of [{ event: 'subscribe', arg: { instType: 'spot', topic: 'books', symbol: 'BTCUSDT' } }, ...valid, gap]) {
        socket.send(JSON.stringify(message))
      }
    })
  })
  const messages = stream({
    exchange: 'bitget',
    filters: [{ channel: 'books', symbols: ['BTCUSDT'] }],
    timeoutIntervalMS: 0,
    withDisconnects: true,
    onError: (error) => errors.push(error)
  })

  try {
    await messages.next() // Subscription acknowledgement.
    for (const message of valid) {
      assert.deepStrictEqual((await messages.next()).value?.message, message)
    }
    assert.strictEqual((await messages.next()).value, undefined)
    assert.strictEqual(errors.length, 1)
    assert.ok(errors[0] instanceof SequenceGapError)
    assert.strictEqual(errors[0].key, 'spot:books:BTCUSDT')
    assert.strictEqual(errors[0].expectedPreviousSequence, 2)
    assert.strictEqual(errors[0].previousSequence, 3)
    assert.strictEqual(errors[0].sequence, 4)
  } finally {
    try {
      await messages.return?.()
    } finally {
      await cleanup()
    }
  }
})

test('bitget-futures maps symbols to their futures instTypes', { timeout: 10000 }, async () => {
  const { server, cleanup } = await createTestWebSocketServer('bitget-futures')
  let subscription: unknown
  server.on('connection', (socket) => {
    socket.once('message', (bytes) => {
      subscription = JSON.parse(bytes.toString())
      socket.send(JSON.stringify({ event: 'subscribe', arg: { instType: 'usdt-futures', topic: 'books', symbol: 'BTCUSDT' } }))
    })
  })
  const messages = stream({
    exchange: 'bitget-futures',
    filters: [{ channel: 'books', symbols: ['BTCUSDT', 'BTCPERP', 'BTCUSD_CM'] }],
    timeoutIntervalMS: 0
  })

  try {
    await messages.next()
    assert.deepStrictEqual(subscription, {
      op: 'subscribe',
      args: [
        { instType: 'usdc-futures', topic: 'books', symbol: 'BTCPERP' },
        { instType: 'usdt-futures', topic: 'books', symbol: 'BTCUSDT' },
        { instType: 'coin-futures', topic: 'books', symbol: 'BTCUSD_CM' }
      ]
    })
  } finally {
    try {
      await messages.return?.()
    } finally {
      await cleanup()
    }
  }
})

test('Bitget sends text pings and handles pong without interrupting market data', { timeout: 10000 }, async (context) => {
  context.mock.timers.enable({ apis: ['setInterval'] })
  const { server, cleanup } = await createTestWebSocketServer('bitget')
  const arg = { instType: 'spot', topic: 'books1', symbol: 'BTCUSDT' }
  const subscribed = { event: 'subscribe', arg }
  const snapshot = { action: 'snapshot', arg, data: [{ a: [['101', '1']], b: [['100', '2']] }] }
  server.on('connection', (socket) => {
    socket.once('ping', () => socket.close())
    socket.once('message', () => {
      socket.send(JSON.stringify(subscribed))
      socket.once('message', (bytes, isBinary) => {
        assert.strictEqual(isBinary, false)
        assert.strictEqual(bytes.toString(), 'ping')
        socket.send('pong')
        socket.send(JSON.stringify(snapshot))
      })
    })
  })

  const messages = stream({
    exchange: 'bitget',
    filters: [{ channel: 'books1', symbols: ['BTCUSDT'] }],
    withDisconnects: true
  })
  try {
    assert.deepStrictEqual((await messages.next()).value?.message, subscribed)
    context.mock.timers.tick(5000)
    assert.deepStrictEqual((await messages.next()).value?.message, { event: 'pong' })
    assert.deepStrictEqual((await messages.next()).value?.message, snapshot)
  } finally {
    await messages.return?.()
    await cleanup()
  }
})
