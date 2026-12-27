import { once } from 'node:events'
import { test } from 'node:test'
import { type WebSocket, WebSocketServer } from 'ws'
import { normalizeBookChanges, normalizeTrades, streamNormalized } from '../dist/index.js'
import { assert } from './assertions.ts'

test(
  'a sequence gap drops the message, reports one disconnect and starts all connections with a new book',
  { timeout: 10_000 },
  async () => {
    const instId = 'BTC-USDT-SWAP'
    const book = (action: string, prevSeqId: number, seqId: number, price: number) => ({
      arg: { channel: 'books', instId },
      action,
      data: [{ asks: [], bids: [[String(price), '1', '0', '1']], ts: '1798329600000', prevSeqId, seqId }]
    })
    const subscriptions: string[] = []
    let bookSocket: WebSocket
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    server.on('connection', (socket) => {
      socket.once('message', (data) => {
        const [{ channel }] = JSON.parse(data.toString()).args
        subscriptions.push(channel)
        if (channel === 'books') bookSocket = socket
        // Trades and books use separate connections. Send the books once both are open.
        const messages = {
          2: [book('snapshot', -1, 10, 100), book('update', 10, 11, 101), book('update', 12, 13, 102)],
          4: [book('snapshot', -1, 50, 200), book('update', 50, 51, 201)]
        }[subscriptions.length]
        messages?.forEach((message) => bookSocket.send(JSON.stringify(message)))
      })
    })
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address !== null && typeof address === 'object')
    process.env.WSS_URL_OKEX_SWAP = `ws://127.0.0.1:${address.port}`

    const errors: string[] = []
    const options = {
      exchange: 'okex-swap' as const,
      symbols: [instId],
      withDisconnectMessages: true,
      onError: (error: Error) => errors.push(error.name)
    }
    const messages = streamNormalized(options, normalizeTrades, normalizeBookChanges)
    try {
      const received = []
      while (received.length < 5) {
        const message = (await messages.next()).value
        received.push(message.type === 'book_change' ? [message.isSnapshot, message.bids[0].price] : message.type)
      }
      assert.deepStrictEqual(received, [[true, 100], [false, 101], 'disconnect', [true, 200], [false, 201]])
      assert.deepStrictEqual(errors, ['SequenceGapError'])
      assert.deepStrictEqual(subscriptions.toSorted(), ['books', 'books', 'trades-all', 'trades-all'])
    } finally {
      delete process.env.WSS_URL_OKEX_SWAP
      await messages.return?.()
      server.close()
    }
  }
)
