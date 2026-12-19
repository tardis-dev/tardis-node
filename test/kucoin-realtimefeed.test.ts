import { test } from 'node:test'
import { stream, streamNormalized, normalizeBookChanges, SequenceGapError } from '../dist/index.js'
import { requestedWaits } from './instant-waits.ts'
import { assert } from './assertions.ts'
import { createTestWebSocketServer } from './helpers/websocket.ts'

function update(sequenceStart: number, sequenceEnd: number, symbol = 'BTC-USDT') {
  return {
    type: 'message',
    topic: `/market/level2:${symbol}`,
    subject: 'trade.l2update',
    data: {
      symbol,
      sequenceStart,
      sequenceEnd,
      time: Date.now(),
      changes: { bids: [['100', String(sequenceEnd), String(sequenceEnd)]], asks: [] }
    }
  }
}
function snapshot(sequence: number) {
  return {
    type: 'message',
    generated: true,
    topic: '/market/level2Snapshot:BTC-USDT',
    subject: 'trade.l2Snapshot',
    code: '200000',
    data: { time: Date.now(), sequence: String(sequence), bids: [['100', String(sequence)]], asks: [] }
  }
}

for (const validateSequence of [true, false]) {
  test(`KuCoin range continuity and symbol isolation: validation=${validateSequence ?? 'default'}`, { timeout: 10000 }, async (context) => {
    const errors: Error[] = []
    const { server, wssURL, cleanup } = await createTestWebSocketServer()
    context.mock.method(globalThis, 'fetch', async (url: Parameters<typeof fetch>[0], options?: Parameters<typeof fetch>[1]) => {
      assert.strictEqual(String(url), 'https://api.kucoin.com/api/v1/bullet-public')
      assert.strictEqual(options?.method, 'POST')
      return Response.json({ data: { token: 'test', instanceServers: [{ endpoint: wssURL }] } })
    })
    const empty = update(111, 115)
    empty.data.changes.bids = []
    const valid = [
      { type: 'welcome', id: 'test' },
      { type: 'ack', id: 'test' },
      { type: 'pong', id: 'test' },
      update(100, 105),
      update(106, 110),
      update(106, 110),
      update(500, 501, 'ETH-USDT'),
      snapshot(50),
      { type: 'message', subject: 'trade.l3match', data: { symbol: 'BTC-USDT', sequenceStart: 9999, sequenceEnd: 10000 } },
      { type: 'message', subject: 'trade.ticker', data: { symbol: 'BTC-USDT', sequenceStart: 9999, sequenceEnd: 10000 } },
      empty, // Empty updates still advance the range.
      update(502, 505, 'ETH-USDT')
    ]
    const gap = update(117, 120)
    server.on('connection', (socket) =>
      socket.once('message', (bytes) => {
        const subscription = JSON.parse(bytes.toString())
        assert.strictEqual(subscription.topic, '/market/level2:BTC-USDT,ETH-USDT')
        for (const message of [...valid, gap]) socket.send(JSON.stringify(message))
      })
    )
    const feed = stream({
      exchange: 'kucoin',
      filters: [{ channel: 'market/level2', symbols: ['BTC-USDT', 'ETH-USDT'] }],
      timeoutIntervalMS: 0,
      validateSequence,
      withDisconnects: true,
      onError: (error) => errors.push(error)
    })
    try {
      for (const message of valid) assert.deepStrictEqual((await feed.next()).value?.message, message)
      const next = (await feed.next()).value
      if (validateSequence === false) {
        assert.deepStrictEqual(next?.message, gap)
        assert.deepStrictEqual(errors, [])
      } else {
        assert.strictEqual(next, undefined)
        assert.strictEqual(errors.length, 1)
        assert.ok(errors[0] instanceof SequenceGapError)
        assert.strictEqual(errors[0].exchange, 'kucoin')
        assert.strictEqual(errors[0].key, 'BTC-USDT')
        assert.strictEqual(errors[0].expectedPreviousSequence, 115)
        assert.strictEqual(errors[0].previousSequence, 116)
        assert.strictEqual(errors[0].sequence, 120)
      }
    } finally {
      await feed.return?.()
      await cleanup()
    }
  })
}

test('KuCoin retries missing and stale sequences without waiting for a quiet symbol', { timeout: 5000 }, async (context) => {
  const { server, wssURL, cleanup } = await createTestWebSocketServer()
  context.after(cleanup)
  let attempts = 0
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('bullet-public')) return Response.json({ data: { token: 'test', instanceServers: [{ endpoint: wssURL }] } })
    if (url.endsWith('symbol=AAA-USDT')) return Response.json({ data: snapshot(50).data })
    attempts++
    if (attempts === 1) return Response.json({ data: { sequence: null } })
    // Sequence 105 covers the first range but leaves a gap before the next one.
    if (attempts === 2) return Response.json({ data: snapshot(105).data })
    return Response.json({ data: snapshot(108).data })
  })
  server.on('connection', (socket) => {
    socket.once('message', () => {
      socket.send(JSON.stringify(update(100, 105)))
      socket.send(JSON.stringify(update(108, 110)))
      const timer = setInterval(() => socket.send(JSON.stringify({ type: 'pong' })), 5)
      socket.on('close', () => clearInterval(timer))
    })
  })
  const symbols = ['AAA-USDT', 'BTC-USDT']
  const feed = stream({
    exchange: 'kucoin',
    filters: [
      { channel: 'market/level2', symbols },
      { channel: 'market/level2Snapshot', symbols }
    ],
    validateSequence: false
  })
  const snapshots = []
  for await (const { message } of feed) {
    if (message.generated) snapshots.push([message.topic, message.data.sequence])
    if (snapshots.length === 2) break
  }
  assert.deepStrictEqual(snapshots, [
    ['/market/level2Snapshot:BTC-USDT', '108'],
    ['/market/level2Snapshot:AAA-USDT', '50']
  ])
  assert.equal(attempts, 3)
})

test('KuCoin releases a quiet book after ten seconds without a level2 update', { timeout: 5000 }, async (context) => {
  const { server, wssURL, cleanup } = await createTestWebSocketServer()
  context.after(cleanup)
  let waitsBeforeSnapshot = 0
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('bullet-public')) return Response.json({ data: { token: 'test', instanceServers: [{ endpoint: wssURL }] } })
    waitsBeforeSnapshot = requestedWaits.length
    return Response.json({ data: snapshot(50).data })
  })
  server.on('connection', (socket) => {
    socket.once('message', () => {
      socket.send(JSON.stringify({ type: 'welcome' }))
      socket.send(JSON.stringify({ type: 'ack' }))
      const timer = setInterval(() => socket.send(JSON.stringify({ type: 'pong' })), 5)
      socket.on('close', () => clearInterval(timer))
    })
  })
  const feed = streamNormalized({ exchange: 'kucoin', symbols: ['BTC-USDT'] }, normalizeBookChanges)
  for await (const book of feed) {
    assert.equal(book.isSnapshot, true)
    assert.equal(book.bids[0].amount, 50)
    break
  }
  const elapsed = requestedWaits.slice(waitsBeforeSnapshot).reduce((sum, delay) => sum + delay, 0)
  assert.equal(elapsed, 10000)
})

test('KuCoin reconnects after persistent mismatch and starts a fresh normalized book', { timeout: 5000 }, async (context) => {
  const { server, wssURL, cleanup } = await createTestWebSocketServer()
  context.after(cleanup)
  let connections = 0
  const errors: Error[] = []
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('bullet-public')) return Response.json({ data: { token: 'test', instanceServers: [{ endpoint: wssURL }] } })
    return Response.json({ data: snapshot(49).data })
  })
  server.on('connection', (socket) => {
    connections++
    socket.once('message', () => {
      socket.send(JSON.stringify({ type: 'ack' }))
      socket.send(JSON.stringify(connections === 1 ? update(100, 105) : update(50, 55)))
      const timer = setInterval(() => socket.send(JSON.stringify({ type: 'pong' })), 5)
      socket.on('close', () => clearInterval(timer))
    })
  })
  const feed = streamNormalized({ exchange: 'kucoin', symbols: ['BTC-USDT'], onError: (error) => errors.push(error) }, normalizeBookChanges)
  for await (const book of feed) {
    assert.equal(book.isSnapshot, true)
    assert.equal(book.bids[0].amount, 55)
    break
  }
  assert.equal(connections, 2)
  assert.equal(errors.length, 1)
  assert.match(errors[0].message, /Could not align KuCoin depth snapshot for BTC-USDT/)
})
