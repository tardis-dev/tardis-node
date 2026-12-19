import { test } from 'node:test'
import { stream, SequenceGapError } from '../dist/index.js'
import { assert } from './assertions.ts'
import { createTestWebSocketServer } from './helpers/websocket.ts'

function update(sequence: number, symbol = 'XBTUSDTM') {
  return {
    type: 'message',
    topic: `/contractMarket/level2:${symbol}`,
    subject: 'level2',
    sn: sequence,
    data: { sequence, change: `100,buy,${sequence}`, timestamp: Date.now() }
  }
}
function snapshot(sequence: number) {
  return {
    type: 'message',
    generated: true,
    topic: '/contractMarket/level2Snapshot:XBTUSDTM',
    subject: 'level2Snapshot',
    code: '200000',
    data: { sequence, symbol: 'XBTUSDTM', bids: [[100, sequence]], asks: [], ts: Date.now() * 1000000 }
  }
}

for (const validateSequence of [true, false]) {
  test(
    `KuCoin Futures continuity and topic isolation: validation=${validateSequence ?? 'default'}`,
    { timeout: 10000 },
    async (context) => {
      const errors: Error[] = []
      const { server, wssURL, cleanup } = await createTestWebSocketServer()
      context.mock.method(globalThis, 'fetch', async (url: Parameters<typeof fetch>[0], options?: Parameters<typeof fetch>[1]) => {
        assert.strictEqual(String(url), 'https://api-futures.kucoin.com/api/v1/bullet-public')
        assert.strictEqual(options?.method, 'POST')
        return Response.json({ data: { token: 'test', instanceServers: [{ endpoint: wssURL }] } })
      })
      const zeroPrice = update(102)
      zeroPrice.data.change = '0,buy,0'
      zeroPrice.sn = 999999 // Use data.sequence, not the envelope counter.
      const valid = [
        { type: 'welcome', id: 'test' },
        { type: 'ack', id: 'test' },
        { type: 'pong', id: 'test' },
        update(100),
        update(101),
        update(101),
        update(500, 'ETHUSDTM'),
        snapshot(50),
        { type: 'message', subject: 'match', topic: '/contractMarket/execution:XBTUSDTM', data: { sequence: 999999 } },
        { type: 'message', subject: 'tickerV2', topic: '/contractMarket/tickerV2:XBTUSDTM', data: { sequence: 999999 } },
        { type: 'message', subject: 'contractDetails', topic: '/contract/details:XBTUSDTM', data: { sequence: 999999 } },
        zeroPrice, // Price/size filtering must not skip continuity checks.
        update(501, 'ETHUSDTM')
      ]
      const gap = update(104)
      server.on('connection', (socket) =>
        socket.once('message', (bytes) => {
          const subscription = JSON.parse(bytes.toString())
          assert.strictEqual(subscription.topic, '/contractMarket/level2:ETHUSDTM,XBTUSDTM')
          for (const message of [...valid, gap]) socket.send(JSON.stringify(message))
        })
      )
      const feed = stream({
        exchange: 'kucoin-futures',
        filters: [{ channel: 'contractMarket/level2', symbols: ['XBTUSDTM', 'ETHUSDTM'] }],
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
          assert.strictEqual(errors[0].exchange, 'kucoin-futures')
          assert.strictEqual(errors[0].key, 'XBTUSDTM')
          assert.strictEqual(errors[0].expectedPreviousSequence, 102)
          assert.strictEqual(errors[0].previousSequence, 103)
          assert.strictEqual(errors[0].sequence, 104)
        }
      } finally {
        await feed.return?.()
        await cleanup()
      }
    }
  )
}

test('KuCoin Futures retries a stale REST snapshot against the first level2 sequence', { timeout: 5000 }, async (context) => {
  const { server, wssURL, cleanup } = await createTestWebSocketServer()
  context.after(cleanup)
  let attempts = 0
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('bullet-public')) return Response.json({ data: { token: 'test', instanceServers: [{ endpoint: wssURL }] } })
    attempts++
    if (attempts === 1) {
      for (const socket of server.clients) {
        socket.send(JSON.stringify(update(100)))
        socket.send(JSON.stringify(update(101)))
      }
    }
    return Response.json({ data: snapshot(attempts === 1 ? 98 : 99).data })
  })
  server.on('connection', (socket) => {
    socket.once('message', () => {
      socket.send(JSON.stringify({ type: 'welcome' }))
      socket.send(JSON.stringify({ type: 'ack' }))
      const timer = setInterval(() => socket.send(JSON.stringify({ type: 'pong' })), 5)
      socket.on('close', () => clearInterval(timer))
    })
  })
  const symbols = ['XBTUSDTM']
  const feed = stream({
    exchange: 'kucoin-futures',
    filters: [
      { channel: 'contractMarket/level2', symbols },
      { channel: 'contractMarket/level2Snapshot', symbols }
    ]
  })
  for await (const { message } of feed) {
    if (message.generated) {
      assert.equal(message.data.sequence, 99)
      break
    }
  }
  assert.equal(attempts, 2)
})

for (const count of [2000, 2100]) {
  test(`KuCoin Futures retries when ${count} pending updates leave no room for the next delta`, { timeout: 5000 }, async (context) => {
    const { server, wssURL, cleanup } = await createTestWebSocketServer()
    context.after(cleanup)
    const lastSequence = 99 + count
    const received = Promise.withResolvers<void>()
    let attempts = 0
    context.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url.endsWith('bullet-public')) return Response.json({ data: { token: 'test', instanceServers: [{ endpoint: wssURL }] } })
      await received.promise
      attempts++
      return Response.json({ data: snapshot(attempts === 1 ? 99 : lastSequence).data })
    })
    server.on('connection', (socket) => {
      socket.once('message', () => {
        for (let i = 0; i < count; i++) socket.send(JSON.stringify(update(100 + i)))
        let sequence = lastSequence + 1
        const timer = setInterval(() => {
          if (attempts > 0) socket.send(JSON.stringify(update(sequence++)))
        }, 5)
        socket.on('close', () => clearInterval(timer))
      })
    })
    const symbols = ['XBTUSDTM']
    const feed = stream({
      exchange: 'kucoin-futures',
      filters: [
        { channel: 'contractMarket/level2', symbols },
        { channel: 'contractMarket/level2Snapshot', symbols }
      ]
    })
    for await (const { message } of feed) {
      if (message.data.sequence === lastSequence) received.resolve()
      if (message.generated) {
        assert.equal(message.data.sequence, lastSequence)
        break
      }
    }
    assert.equal(attempts, 2)
  })
}
