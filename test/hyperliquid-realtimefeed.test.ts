import { test } from 'node:test'
import { deflateRawSync } from 'node:zlib'
import { assert } from './assertions.ts'
import { createTestWebSocketServer } from './helpers/websocket.ts'
import { normalizeBookChanges, streamNormalized } from '../dist/index.js'
import type { Filter } from '../dist/types.js'
import { HyperliquidRealTimeFeed } from '../dist/realtimefeeds/hyperliquid.js'

class TestHyperliquidRealTimeFeed extends HyperliquidRealTimeFeed {
  map(filters: Filter<string>[]) {
    return this.mapToSubscribeMessages(filters)
  }
}

test('maps fastBook to the Hyperliquid fast l2Book subscription', () => {
  const feed = new TestHyperliquidRealTimeFeed('hyperliquid', [], undefined)

  assert.deepStrictEqual(feed.map([{ channel: 'fastBook', symbols: ['BTC'] }]), [
    {
      method: 'subscribe',
      subscription: { coin: 'BTC', type: 'l2Book', fast: true }
    }
  ])
})

test('streams Hyperliquid l2 snapshots and deltas and resets the book on reconnect', { timeout: 10000 }, async () => {
  const { server, cleanup } = await createTestWebSocketServer('hyperliquid')
  const coin = 'xyz:NVDA'
  const time = Date.parse('2026-12-04T11:00:00Z')
  const subscriptions: unknown[] = []

  server.on('connection', (socket) => {
    socket.once('message', (message) => {
      subscriptions.push(JSON.parse(message.toString()))
      const send = (data: unknown) => socket.send(JSON.stringify({ channel: 'l2', data }))
      const delta = { c: coin, t: time + 500, l: [[], []], r: [[0], []] }
      // This diff must be ignored until a snapshot arrives, including after a reconnect.
      send({ u: delta })

      const levels =
        subscriptions.length === 1
          ? [
              ['102', '101', '100'],
              ['103', '104']
            ]
          : [['90'], ['110']]
      send({ s: { coin, time: time + 1000, levels: levels.map((side) => side.map((px) => ({ px, sz: '1', n: 1 }))) } })
      // A late diff older than the snapshot and one at the same timestamp are both covered by it.
      send({ u: delta })
      send({ u: { ...delta, t: time + 1000 } })

      if (subscriptions.length === 1) {
        const diff = {
          c: coin,
          t: time + 1500,
          l: [
            [
              { p: '102', s: '3' },
              { p: '99', s: '4' }
            ],
            []
          ],
          r: [[0, 2], [0]]
        }
        send({ c: deflateRawSync(JSON.stringify(diff)).toString('base64') })
        send({ u: { ...delta, t: time + 2000, r: [[1], [0]] } })
      } else {
        send({ u: { ...delta, t: time + 1500 } })
      }
    })
  })

  const messages = streamNormalized({ exchange: 'hyperliquid', symbols: ['XYZ:NVDA'], withDisconnectMessages: true }, normalizeBookChanges)
  try {
    const snapshot = (await messages.next()).value
    assert.partialDeepStrictEqual(snapshot, { type: 'book_change', symbol: 'XYZ:NVDA', isSnapshot: true })
    assert.partialDeepStrictEqual((await messages.next()).value, {
      isSnapshot: false,
      timestamp: new Date(time + 1500),
      bids: [
        { price: 102, amount: 0 },
        { price: 100, amount: 0 },
        { price: 102, amount: 3 },
        { price: 99, amount: 4 }
      ],
      asks: [{ price: 103, amount: 0 }]
    })
    assert.partialDeepStrictEqual((await messages.next()).value, {
      isSnapshot: false,
      bids: [{ price: 101, amount: 0 }],
      asks: [{ price: 104, amount: 0 }]
    })

    server.clients.values().next().value!.terminate()
    assert.partialDeepStrictEqual((await messages.next()).value, { type: 'disconnect' })
    assert.partialDeepStrictEqual((await messages.next()).value, {
      isSnapshot: true,
      bids: [{ price: 90, amount: 1 }],
      asks: [{ price: 110, amount: 1 }]
    })
    assert.partialDeepStrictEqual((await messages.next()).value, { isSnapshot: false, bids: [{ price: 90, amount: 0 }] })
    assert.deepStrictEqual(subscriptions, Array(2).fill({ method: 'subscribe', subscription: { type: 'l2', c: coin } }))
  } finally {
    await messages.return?.()
    await cleanup()
  }
})
