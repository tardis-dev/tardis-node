import { once } from 'node:events'
import { test } from 'node:test'
import { WebSocketServer } from 'ws'
import { assert } from './assertions.ts'
import { createTestWebSocketServer } from './helpers/websocket.ts'
import { stream, streamNormalized, normalizeBookChanges, SequenceGapError } from '../dist/index.js'

test('Gate routes mixed markets into separate subscriptions and retains decimal sizes', async (t) => {
  const server = new WebSocketServer({ port: 0 })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address !== null && typeof address !== 'string')
  const previousUrl = process.env.WSS_URL_GATE_IO_FUTURES
  process.env.WSS_URL_GATE_IO_FUTURES = `ws://127.0.0.1:${address.port}`
  t.after(() => {
    if (previousUrl === undefined) delete process.env.WSS_URL_GATE_IO_FUTURES
    else process.env.WSS_URL_GATE_IO_FUTURES = previousUrl
  })
  const connections: { header: string | string[] | undefined; messages: any[] }[] = []
  server.on('connection', (socket, request) => {
    const connection = { header: request.headers['x-gate-size-decimal'], messages: [] as any[] }
    connections.push(connection)
    socket.on('message', (bytes) => {
      const message = JSON.parse(bytes.toString())
      connection.messages.push(message)
      socket.send(JSON.stringify({ channel: message.channel, event: 'subscribe', result: { status: 'success' } }))
    })
  })
  const symbols = ['BTC_USDT', 'ETH_USDT', 'BTC_USD', 'BTC_USD1', 'ETH_USDT_20261023']
  const messages = stream({
    exchange: 'gate-io-futures',
    filters: [
      { channel: 'obu', symbols },
      { channel: 'trades', symbols },
      { channel: 'public_liquidates', symbols: ['ETH_USDT', 'BTC_USD1', 'ETH_USDT_20261023'] },
      { channel: 'order_book', symbols: ['BTC_USDT'] }
    ]
  })
  try {
    // Five individual OBU subscriptions, four trade batches, two liquidation batches and one legacy book.
    for (let i = 0; i < 12; i++) await messages.next()
    assert.strictEqual(connections.length, 4)
    assert.ok(connections.every((c) => c.header === '1'))
    const subscriptions = connections.flatMap((c) => c.messages)
    assert.deepStrictEqual(
      subscriptions
        .filter((s) => s.channel === 'futures.obu')
        .flatMap((s) => s.payload)
        .sort(),
      ['ob.BTC_USD.400', 'ob.BTC_USD1.400', 'ob.BTC_USDT.400', 'ob.ETH_USDT.400', 'ob.ETH_USDT_20261023.100'].sort()
    )
    for (const connection of connections) {
      const trade = connection.messages.find((s) => s.channel === 'futures.trades')
      const bookSymbols = connection.messages
        .filter((s) => s.channel === 'futures.obu')
        .map((s) => s.payload[0].slice(3, s.payload[0].lastIndexOf('.')))
      assert.deepStrictEqual(trade.payload.sort(), bookSymbols.sort())
    }
    assert.deepStrictEqual(subscriptions.find((s) => s.channel === 'futures.order_book').payload, ['BTC_USDT', '20', '0'])
    assert.deepStrictEqual(
      subscriptions
        .filter((s) => s.channel === 'futures.public_liquidates')
        .flatMap((s) => s.payload)
        .sort(),
      ['BTC_USD1', 'ETH_USDT']
    )
  } finally {
    await messages.return!()
    for (const socket of server.clients) socket.terminate()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('Gate rejects absent symbols, unknown settlement and delivery liquidations', async () => {
  for (const filter of [
    { channel: 'obu' as const },
    { channel: 'obu' as const, symbols: [] },
    { channel: 'obu' as const, symbols: ['BTC_EUR'] },
    { channel: 'public_liquidates' as const, symbols: ['ETH_USDT_20261023'] }
  ]) {
    const messages = stream({ exchange: 'gate-io-futures', filters: [filter] })
    await assert.rejects(messages.next())
    await messages.return!()
  }
})

test('Gate OBU rejects discontinuities before output and recovers from a fresh snapshot', { timeout: 15000 }, async () => {
  const { server, cleanup } = await createTestWebSocketServer('gate-io-futures')
  let connections = 0
  const errors: Error[] = []
  server.on('connection', (socket) => {
    const generation = ++connections
    socket.once('message', () => {
      const push = (symbol: string, result: object) =>
        socket.send(
          JSON.stringify({
            channel: 'futures.obu',
            event: 'update',
            result: { s: `ob.${symbol}.400`, t: 1791797259343, ...result }
          })
        )
      if (generation === 1) {
        push('BTC_USDT', { full: true, u: 100, b: [['100', '1']] })
        push('ETH_USDT', { full: true, u: 900, b: [['200', '1']] })
        push('BTC_USDT', { U: 101, u: 102 }) // empty updates still advance sequence
        push('BTC_USDT', { U: 104, u: 105, b: [['100', '99']] }) // missing update 103
        push('BTC_USDT', { U: 106, u: 107, b: [['100', '99']] })
      } else if (generation === 2) {
        // This would match stale sequence state if reconnect did not clear it.
        push('BTC_USDT', { U: 103, u: 104, b: [['100', '99']] })
      } else {
        push('BTC_USDT', { full: true, u: 500, b: [['100', '2']] })
        push('BTC_USDT', { U: 501, u: 502, b: [['100', '3']] })
        push('BTC_USDT', { full: true, u: 10, b: [['100', '4']] })
        push('BTC_USDT', { U: 11, u: 11, b: [['100', '0']] })
      }
    })
  })
  const messages = streamNormalized(
    {
      exchange: 'gate-io-futures',
      symbols: ['BTC_USDT', 'ETH_USDT'],
      withDisconnectMessages: true,
      onError: (error) => errors.push(error)
    },
    normalizeBookChanges
  )
  try {
    const output = []
    for await (const message of messages) {
      output.push(message)
      if (message.type === 'book_change' && message.bids[0]?.amount === 0) break
    }
    assert.strictEqual(connections, 3)
    assert.strictEqual(errors.length, 2)
    assert.ok(errors[0] instanceof SequenceGapError)
    assert.match(errors[1].message, /OBU snapshot required/)
    assert.strictEqual(output.filter((message) => message.type === 'disconnect').length, 2)
    const books = output.filter((message) => message.type === 'book_change')
    assert.deepStrictEqual(
      books.map((message) => message.bids[0]?.amount),
      [1, 1, undefined, 2, 3, 4, 0]
    )
    assert.deepStrictEqual(
      books.map((message) => message.isSnapshot),
      [true, true, false, true, false, true, false]
    )
  } finally {
    await messages.return!()
    await cleanup()
  }
})

function obu(u: number, U?: number, symbol = 'BTC_USDT', event = 'update') {
  return {
    channel: 'futures.obu',
    event,
    result: {
      s: `ob.${symbol}.${/_USDT_\d{8}$/.test(symbol) ? 100 : 400}`,
      t: 1793955600000,
      u,
      ...(U === undefined ? { full: true } : { U }),
      b: [['100', '0.25']]
    }
  }
}

test('Gate futures OBU ranges sequence update and all events', { timeout: 10000 }, async () => {
  const symbol = 'BTC_USDT'
  const valid = [
    { channel: 'futures.obu', event: 'subscribe', result: { status: 'success' } },
    obu(0, undefined, symbol, 'update'),
    obu(3, 1, symbol, 'update'),
    { channel: 'futures.book_ticker', event: 'update', result: { s: symbol, u: 9999 } },
    { channel: 'futures.order_book', event: 'all', result: { contract: symbol } },
    { channel: 'futures.pong' },
    obu(4, 4, symbol, 'update'),
    obu(900, undefined, symbol, 'all'),
    obu(903, 901, symbol, 'all')
  ]
  const gap = obu(906, 905, symbol, 'all'),
    errors: Error[] = []
  const { server, cleanup } = await createTestWebSocketServer('gate-io-futures')
  server.on('connection', (socket) =>
    socket.once('message', () => {
      for (const message of [...valid, gap]) socket.send(JSON.stringify(message))
    })
  )
  const messages = stream({
    exchange: 'gate-io-futures',
    filters: [{ channel: 'obu', symbols: [symbol] }],
    timeoutIntervalMS: 0,
    withDisconnects: true,
    onError: (error) => errors.push(error)
  })
  try {
    for (const message of valid) assert.deepStrictEqual((await messages.next()).value?.message, message)
    assert.strictEqual((await messages.next()).value, undefined)
    assert.strictEqual(errors.length, 1)
    assert.ok(errors[0] instanceof SequenceGapError)
    assert.strictEqual(errors[0].exchange, 'gate-io-futures')
    assert.strictEqual(errors[0].key, valid[1].result!.s)
    assert.strictEqual(errors[0].expectedPreviousSequence, 903)
    assert.strictEqual(errors[0].previousSequence, 904)
    assert.strictEqual(errors[0].sequence, 906)
  } finally {
    try {
      await messages.return?.()
    } finally {
      await cleanup()
    }
  }
})

test('Gate futures recovery across all settlements', { timeout: 10000 }, async () => {
  const symbols = ['BTC_USDT', 'BTC_USD', 'BTC_USD1', 'BTC_USDT_20261225']
  const connections: { socket: import('ws').WebSocket; symbol?: string }[] = []
  const { server, cleanup } = await createTestWebSocketServer('gate-io-futures')
  server.on('connection', (socket) => {
    const first = connections.length < 4,
      connection: { socket: import('ws').WebSocket; symbol?: string } = { socket }
    connections.push(connection)
    socket.once('message', (bytes) => {
      const request = JSON.parse(bytes.toString()),
        topic = request.payload[0]
      const symbol = topic.slice(3, topic.lastIndexOf('.'))
      connection.symbol = symbol
      socket.send(JSON.stringify(obu(first ? 100 : 1, undefined, symbol)))
    })
  })
  const errors: Error[] = []
  const messages = streamNormalized(
    {
      exchange: 'gate-io-futures',
      symbols,
      timeoutIntervalMS: 0,
      withDisconnectMessages: true,
      onError: (error: Error) => errors.push(error)
    },
    normalizeBookChanges
  )
  try {
    const initial = new Set<string>()
    while (initial.size < symbols.length) {
      const item = (await messages.next()).value as any
      initial.add(item.symbol)
    }
    const original = connections.slice()
    original.find((connection) => connection.symbol === 'BTC_USDT')!.socket.send(JSON.stringify(obu(103, 103)))
    assert.strictEqual((await messages.next()).value.type, 'disconnect')
    const recovered = new Set<string>()
    while (recovered.size < symbols.length) {
      const item = (await messages.next()).value as any
      assert.strictEqual(item.isSnapshot, true)
      recovered.add(item.symbol)
    }
    assert.deepStrictEqual(recovered, initial)
    assert.strictEqual(connections.length, 8)
    assert.ok(original.every((connection) => connection.socket.readyState === 3))
    assert.strictEqual(errors.length, 1)
    assert.ok(errors[0] instanceof SequenceGapError)
  } finally {
    try {
      await messages.return?.()
    } finally {
      await cleanup()
    }
  }
})

test('Gate futures requires a snapshot even with validation=false', { timeout: 10000 }, async () => {
  const { server, cleanup } = await createTestWebSocketServer('gate-io-futures')
  server.on('connection', (socket) => socket.once('message', () => socket.send(JSON.stringify(obu(11, 11)))))
  const errors: Error[] = []
  const messages = stream({
    exchange: 'gate-io-futures',
    filters: [{ channel: 'obu', symbols: ['BTC_USDT'] }],
    timeoutIntervalMS: 0,
    validateSequence: false,
    withDisconnects: true,
    onError: (error) => errors.push(error)
  })
  try {
    assert.strictEqual((await messages.next()).value, undefined)
    assert.strictEqual(errors.length, 1)
    assert.match(errors[0].message, /OBU snapshot required/)
  } finally {
    try {
      await messages.return?.()
    } finally {
      await cleanup()
    }
  }
})
