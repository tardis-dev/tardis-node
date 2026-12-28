import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { type WebSocket, WebSocketServer } from 'ws'
import { normalizeBookChanges, normalizeLiquidations, streamNormalized } from '../dist/index.js'
import { assert } from './assertions.ts'

for (const connections of [1, 2]) {
  test(`a dropped connection restarts only its own book from a new snapshot, with ${connections} open`, { timeout: 10_000 }, async (t) => {
    // The test answers each REST snapshot request itself, so a snapshot can arrive after its connection dropped.
    const snapshotRequests: ((response: Response) => void)[] = []
    t.mock.method(globalThis, 'fetch', (url: string) => {
      if (url.includes('/depth?')) return new Promise<Response>((resolve) => snapshotRequests.push(resolve))
      return Promise.resolve(Response.json({ rateLimits: [{ rateLimitType: 'REQUEST_WEIGHT', limit: 2400 }] }))
    })
    const waitForCount = (items: unknown[], count: number) =>
      t.waitFor(() => assert.strictEqual(items.length, count), { interval: 5, timeout: 10_000 })
    const snapshotRequest = async (count: number) => {
      await waitForCount(snapshotRequests, count)
      return (lastUpdateId: number, price: number) =>
        snapshotRequests[count - 1](Response.json({ lastUpdateId, bids: [[String(price), '1']], asks: [] }))
    }

    const sockets: { public: WebSocket[]; market: WebSocket[] } = { public: [], market: [] }
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    server.on('connection', (socket, request) => {
      sockets[request.url === '/public/stream' ? 'public' : 'market'].push(socket)
      // The feed returns a REST snapshot only together with the next WebSocket message, so keep them coming.
      const confirming = setInterval(() => socket.send('{"result":null,"id":1}'), 5)
      socket.on('close', () => clearInterval(confirming))
    })
    await once(server, 'listening')
    process.env.WSS_URL_BINANCE_FUTURES = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`

    const sendUpdate = (previousId: number, id: number, price: number) => {
      const data = { e: 'depthUpdate', E: 1798329600000, s: 'BTCUSDT', U: id, u: id, pu: previousId, b: [[String(price), '1']], a: [] }
      sockets.public.at(-1)!.send(JSON.stringify({ stream: 'btcusdt@depth@0ms', data }))
    }
    const errors: string[] = []
    const messages = streamNormalized(
      {
        exchange: 'binance-futures',
        symbols: ['btcusdt'],
        withDisconnectMessages: true,
        onError: (error) => errors.push(error.name)
      },
      // Liquidations come over a second connection.
      ...(connections === 1 ? [normalizeBookChanges] : [normalizeBookChanges, normalizeLiquidations])
    )
    const next = async () => {
      const message = (await messages.next()).value
      if (message.type === 'book_change') return [message.isSnapshot ? 'snapshot' : 'update', message.bids[0].price]
      if (message.type === 'disconnect') return ['disconnect', message.dataType, message.symbols]
      return [message.type, message.price]
    }
    const bookDisconnect = ['disconnect', connections === 1 ? undefined : 'book_change', ['BTCUSDT']]

    t.after(async () => {
      await messages.return?.()
      // An unanswered request would keep the process running until it times out.
      for (const answer of snapshotRequests) answer(Response.json({}))
      server.close()
      delete process.env.WSS_URL_BINANCE_FUTURES
    })

    // The feed runs only while a message is awaited, so ask for the next one before waiting for its snapshot request.
    let received = next()
    const answerFirst = await snapshotRequest(1)
    await waitForCount(sockets.market, connections - 1)
    answerFirst(10, 100)
    assert.deepStrictEqual(await received, ['snapshot', 100])
    sendUpdate(10, 11, 101)
    assert.deepStrictEqual(await next(), ['update', 101])

    // Update 12 is missing.
    sendUpdate(12, 13, 103)
    assert.deepStrictEqual(await next(), bookDisconnect)
    assert.deepStrictEqual(errors, ['SequenceGapError'])

    received = next()
    const answerDropped = await snapshotRequest(2)
    sockets.public[1].terminate()
    assert.deepStrictEqual(await received, bookDisconnect)

    received = next()
    const answerCurrent = await snapshotRequest(3)
    answerDropped(20, 200)
    answerCurrent(5, 300)
    assert.deepStrictEqual(await received, ['snapshot', 300])
    sendUpdate(5, 6, 301)
    assert.deepStrictEqual(await next(), ['update', 301])

    if (connections === 1) return
    const order = { s: 'BTCUSDT', S: 'SELL', X: 'FILLED', ap: '99', z: '1', T: 1798329600000 }
    sockets.market[0].send(JSON.stringify({ stream: 'btcusdt@forceOrder', data: { e: 'forceOrder', o: order } }))
    assert.deepStrictEqual(await next(), ['liquidation', 99])
    assert.deepStrictEqual([sockets.public.length, sockets.market.length], [3, 1])
  })
}
