import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { mock, test } from 'node:test'
import { type WebSocket, WebSocketServer } from 'ws'
import * as handy from '../dist/handy.js'
import { assert } from './assertions.ts'

// Each depth update sets one of ten bid levels to an amount equal to its update id, so the book at any update id is known.
const books = new Map(['BTCUSDT', 'ETHUSDT'].map((symbol) => [symbol, { updateId: 0, levels: new Map<string, string>() }]))
const priceFor = (updateId: number) => 100 + (updateId % 10)

function levelsAt(updateId: number) {
  const levels = new Map<number, number>()
  for (let id = Math.max(1, updateId - 9); id <= updateId; id++) {
    levels.set(priceFor(id), id)
  }
  return levels
}

// Every poll returns another open interest, so each one produces a ticker.
let openInterest = 0

mock.module('../dist/handy.js', {
  exports: {
    ...handy,
    getJSON: async (url: string) => {
      const { pathname, searchParams } = new URL(url)
      if (pathname.endsWith('/exchangeInfo')) {
        return { data: { rateLimits: [{ rateLimitType: 'REQUEST_WEIGHT', limit: 2400 }] }, headers: {} }
      }

      const symbol = searchParams.get('symbol')!
      if (pathname.endsWith('/depth')) {
        const book = books.get(symbol)!
        return { data: { lastUpdateId: book.updateId, bids: [...book.levels], asks: [] }, headers: {} }
      }

      return { data: { symbol, openInterest: String(++openInterest), time: Date.now() }, headers: {} }
    }
  }
})

const { normalizeBookChanges, normalizeDerivativeTickers, normalizeTrades, streamNormalized } = await import('../dist/index.js')

type ExchangeConnection = { id: number; path: string; socket: WebSocket; streams: Set<string> }

// /public delivers trades and books, /market delivers derivative tickers.
for (const dropped of ['/public', '/market']) {
  test(`a dropped Binance futures ${dropped} connection restarts alone`, { timeout: 15_000 }, async () => {
    const connections: ExchangeConnection[] = []
    const server = new WebSocketServer({ port: 0 })
    await once(server, 'listening')
    const previousUrl = process.env.WSS_URL_BINANCE_FUTURES
    process.env.WSS_URL_BINANCE_FUTURES = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`
    process.env.BINANCE_FUTURES_OPEN_INTEREST_POLLING_INTERVAL_MS = '1000'

    server.on('connection', (socket, request) => {
      const connection = { id: connections.length + 1, path: request.url!, socket, streams: new Set<string>() }
      connections.push(connection)
      socket.on('message', (payload) => {
        const { params, id } = JSON.parse(payload.toString())
        params.forEach((stream: string) => connection.streams.add(stream))
        socket.send(JSON.stringify({ result: null, id }))
      })
    })

    const send = (stream: string, data: (connection: ExchangeConnection) => object) => {
      for (const connection of connections) {
        if (connection.socket.readyState === connection.socket.OPEN && connection.streams.has(stream)) {
          connection.socket.send(JSON.stringify({ stream, data: data(connection) }))
        }
      }
    }

    const publishing = setInterval(() => {
      for (const [s, book] of books) {
        const u = ++book.updateId
        const price = String(priceFor(u))
        book.levels.set(price, String(u))
        const symbol = s.toLowerCase()
        const E = Date.now()
        send(`${symbol}@depth@0ms`, () => ({ e: 'depthUpdate', E, T: E, s, U: u, u, pu: u - 1, b: [[price, String(u)]], a: [] }))
        send(`${symbol}@trade`, () => ({ e: 'trade', E, T: E, s, t: u, p: price, q: '1', m: false }))
        // Index prices carry the id of the connection that delivered them. A new /market stays silent until open interest produced a ticker.
        if (connections.length < 3 || afterDrop().some((m) => m.type === 'derivative_ticker'))
          send(`${symbol}@markPrice@1s`, (c) => ({ e: 'markPriceUpdate', E, s, p: String(u), i: String(c.id), r: '0.0001', T: E }))
      }
    }, 5)

    const messages = streamNormalized(
      { exchange: 'binance-futures', symbols: ['btcusdt', 'ethusdt'], withDisconnectMessages: true },
      normalizeTrades,
      normalizeBookChanges,
      normalizeDerivativeTickers
    )

    const output: any[] = []
    const bookChanges = (from: any[], symbol: string) => from.filter((m) => m.type === 'book_change' && m.symbol === symbol)
    const hasBookUpdates = (from: any[], count: number) => [...books.keys()].every((symbol) => bookChanges(from, symbol).length > count)
    const afterDrop = () => output.slice(output.findIndex((m) => m.type === 'disconnect'))
    let droppedConnection: ExchangeConnection | undefined
    const marketId = () => connections.findLast((c) => c.path.startsWith('/market'))!.id

    try {
      for await (const message of messages) {
        output.push(message)
        if (droppedConnection === undefined) {
          if (hasBookUpdates(output, 5) && output.some((m) => m.type === 'derivative_ticker')) {
            droppedConnection = connections.find((c) => c.path.startsWith(dropped))!
            droppedConnection.socket.terminate()
          }
        } else if (
          output.some((m) => m.type === 'disconnect') &&
          connections.length === 3 &&
          hasBookUpdates(afterDrop(), 20) &&
          afterDrop().some((m) => m.indexPrice === marketId())
        ) {
          break
        }
      }
    } finally {
      clearInterval(publishing)
      await messages.return?.()
      for (const socket of server.clients) socket.terminate()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      if (previousUrl === undefined) delete process.env.WSS_URL_BINANCE_FUTURES
      else process.env.WSS_URL_BINANCE_FUTURES = previousUrl
      delete process.env.BINANCE_FUTURES_OPEN_INTEREST_POLLING_INTERVAL_MS
    }

    assert.equal(connections.filter((c) => c.path.startsWith(dropped)).length, 2)
    assert.equal(connections.length, 3, 'the other connection must not be opened again')
    assert.deepEqual(
      output.filter((m) => m.type === 'disconnect').map((m) => [m.dataType, m.symbols]),
      (dropped === '/public' ? ['trade', 'book_change'] : ['derivative_ticker']).map((dataType) => [dataType, [...books.keys()]])
    )

    for (const symbol of books.keys()) {
      // A dropped /public restarts the book from a snapshot. A dropped /market leaves it running without a gap.
      const [snapshot, ...updates] = bookChanges(dropped === '/public' ? afterDrop() : output, symbol)
      assert.equal(snapshot.isSnapshot, true)
      let updateId = Math.max(...snapshot.bids.map((level: any) => level.amount))
      assert.deepEqual(new Map(snapshot.bids.map((level: any) => [level.price, level.amount])), levelsAt(updateId))
      for (const [index, update] of updates.entries()) {
        // Binance futures keeps the event ending at the snapshot lastUpdateId, which repeats absolute amounts
        if (index === 0 && update.bids[0].amount === updateId) continue
        updateId++
        assert.equal(update.isSnapshot, false)
        assert.deepEqual(update.bids, [{ price: priceFor(updateId), amount: updateId }], `${symbol} update ${updateId}`)
      }
    }

    // Open interest is still polled while /market is down. Those tickers must not repeat prices of the dropped connection.
    const indexPrices = new Set(afterDrop().flatMap((m) => (m.type === 'derivative_ticker' ? [m.indexPrice] : [])))
    assert.deepEqual([...indexPrices], dropped === '/market' ? [undefined, 3] : [marketId()])
  })
}
