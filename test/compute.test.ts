import { describe, test } from 'node:test'
import { assert } from './assertions.ts'
import { compute, computeBookSnapshots, computeTradeBars } from '../dist/index.js'
import type { BookChange, Trade } from '../dist/index.js'

const createBookChange = (bids: BookChange['bids'], asks: BookChange['asks'], isSnapshot = false): BookChange => ({
  type: 'book_change',
  exchange: 'bitmex',
  isSnapshot,
  asks,
  bids,
  localTimestamp: new Date('2019-08-01T00:00:00.132Z'),
  timestamp: new Date('2019-08-01T00:00:00.132Z'),
  symbol: 'XBTUSD'
})

const prices = (levels: { price?: number }[]) => levels.map(({ price }) => price)

describe('compute(messages, types)', () => {
  test('should compute correct trade bars based on provided messages', async (t) => {
    let tradesMessages = async function* (): AsyncIterableIterator<Trade> {
      yield {
        type: 'trade',
        exchange: 'bitmex',
        amount: 200,
        symbol: 'XBTUSD',
        id: 'asd',
        price: 1000,
        side: 'buy',
        timestamp: new Date('2019-08-01T00:00:00.132Z'),
        localTimestamp: new Date('2019-08-01T00:00:00.132Z')
      }

      yield {
        type: 'trade',
        exchange: 'bitmex',
        amount: 2000,
        symbol: 'XBTUSD',
        id: 'sadasd',
        price: 1000,
        side: 'buy',
        timestamp: new Date('2019-08-01T00:01:00.000Z'),
        localTimestamp: new Date('2019-08-01T00:01:00.132Z')
      }

      yield {
        type: 'trade',
        exchange: 'bitmex',
        amount: 200,
        symbol: 'XBTUSD',
        id: 'asdssd',
        price: 1005,
        side: 'sell',
        timestamp: new Date('2019-08-01T00:01:01.000Z'),
        localTimestamp: new Date('2019-08-01T00:01:01.132Z')
      }

      yield {
        type: 'trade',
        exchange: 'bitmex',
        amount: 2000,
        symbol: 'XBTUSD',
        id: 'asddfssd',
        price: 1015,
        side: 'buy',
        timestamp: new Date('2019-08-01T00:01:02.000Z'),
        localTimestamp: new Date('2019-08-01T00:01:02.132Z')
      }

      // Some exchanges, such as dYdX, send an older trade after a newer one. It must not become the close.
      yield {
        type: 'trade',
        exchange: 'bitmex',
        amount: 100,
        symbol: 'XBTUSD',
        id: 'older',
        price: 1007,
        side: 'buy',
        timestamp: new Date('2019-08-01T00:01:01.500Z'),
        localTimestamp: new Date('2019-08-01T00:01:02.140Z')
      }

      yield {
        type: 'trade',
        exchange: 'bitmex',
        amount: 200,
        symbol: 'XBTUSD',
        id: 'sdfc',
        price: 1013,
        side: 'buy',
        timestamp: new Date('2019-08-01T00:04:00.120Z'),
        localTimestamp: new Date('2019-08-01T00:04:01.132Z')
      }

      yield {
        type: 'trade',
        exchange: 'bitmex',
        amount: 2000,
        symbol: 'XBTUSD',
        id: 'sdfsdfc',
        price: 1010,
        side: 'sell',
        timestamp: new Date('2019-08-01T00:06:00.100Z'),
        localTimestamp: new Date('2019-08-01T00:06:01.132Z')
      }
    }

    const withComputedTypes = compute(
      tradesMessages(),
      computeTradeBars({ kind: 'time', interval: 60 * 1000, name: 'trade_bar_1_minute' }),
      computeTradeBars({ kind: 'tick', interval: 2, name: 'trade_bar_2ticks' }),
      computeTradeBars({ kind: 'volume', interval: 2200, name: 'trade_bar_2200vol' })
    )
    const bufferedMessages = []

    for await (const message of withComputedTypes) {
      bufferedMessages.push(message)
    }

    t.assert.snapshot(bufferedMessages)
  })

  test('should produce correct book snapshots based on provided messages', async (t) => {
    let messages = async function* (): AsyncIterableIterator<Trade | BookChange> {
      yield {
        type: 'trade',
        exchange: 'bitmex',
        amount: 200,
        symbol: 'XBTUSD',
        id: 'asd',
        price: 1000,
        side: 'buy',
        timestamp: new Date('2019-08-01T00:00:00.132Z'),
        localTimestamp: new Date('2019-08-01T00:00:00.132Z')
      }

      yield {
        type: 'book_change',
        exchange: 'bitmex',
        isSnapshot: true,
        asks: [
          { price: 200, amount: 20 },
          { price: 120, amount: 1 }
        ],
        bids: [{ price: 119, amount: 20 }],
        localTimestamp: new Date('2019-08-01T00:00:00.132Z'),
        timestamp: new Date('2019-08-01T00:00:00.132Z'),
        symbol: 'XBTUSD'
      }

      yield {
        type: 'book_change',
        exchange: 'bitmex',
        isSnapshot: false,
        asks: [{ price: 120, amount: 10 }],
        bids: [],
        localTimestamp: new Date('2019-08-01T00:00:10.132Z'),
        timestamp: new Date('2019-08-01T00:00:10.132Z'),
        symbol: 'XBTUSD'
      }

      yield {
        type: 'book_change',
        exchange: 'bitmex',
        isSnapshot: false,
        asks: [{ price: 201, amount: 10 }],
        bids: [],
        localTimestamp: new Date('2019-08-01T00:00:12.132Z'),
        timestamp: new Date('2019-08-01T00:00:12.132Z'),
        symbol: 'XBTUSD'
      }

      yield {
        type: 'book_change',
        exchange: 'bitmex',
        isSnapshot: false,
        asks: [{ price: 200, amount: 220 }],
        bids: [],
        localTimestamp: new Date('2019-08-01T00:00:12.132Z'),
        timestamp: new Date('2019-08-01T00:00:12.132Z'),
        symbol: 'XBTUSD'
      }

      yield {
        type: 'book_change',
        exchange: 'bitmex',
        isSnapshot: false,
        asks: [],
        bids: [{ price: 120, amount: 20 }],
        localTimestamp: new Date('2019-08-01T00:00:13.132Z'),
        timestamp: new Date('2019-08-01T00:00:13.132Z'),
        symbol: 'XBTUSD'
      }
    }

    const withComputedTypes = compute(
      messages(),
      computeBookSnapshots({ depth: 2, interval: 1000 }),
      computeBookSnapshots({ depth: 1, interval: 0, name: 'quotes' }),
      computeBookSnapshots({ depth: 3, interval: 1000, grouping: 10 })
    )

    const bufferedMessages = []

    for await (const message of withComputedTypes) {
      bufferedMessages.push(message)
    }

    t.assert.snapshot(bufferedMessages)
  })

  test('clears grouped levels when a book side shrinks', async () => {
    const levels = (amounts: number[]) => amounts.map((amount, i) => ({ price: 100.9 - i, amount }))
    const messages = async function* (): AsyncIterableIterator<BookChange> {
      yield createBookChange(levels([1, 2, 3]), [{ price: 101.1, amount: 4 }], true)
      yield createBookChange(levels([1, 0, 0]), [{ price: 101.1, amount: 0 }])
    }
    const snapshots = await Array.fromAsync(compute(messages(), computeBookSnapshots({ depth: 3, grouping: 1, interval: 0 })))

    assert.deepStrictEqual(
      snapshots.flatMap((message) => (message.type === 'book_snapshot' ? [[message.bids, message.asks].map(prices)] : [])),
      [
        [
          [100, 99, 98],
          [102, undefined, undefined]
        ],
        [
          [100, undefined, undefined],
          [undefined, undefined, undefined]
        ]
      ]
    )
  })

  test('groups negative and decimal boundary prices outward without -0', async () => {
    const spreadMessages = async function* (): AsyncIterableIterator<BookChange> {
      yield createBookChange(
        [
          { price: -50, amount: 0.3 },
          { price: -51, amount: 0.2 },
          { price: -70, amount: 1 }
        ],
        [
          { price: -5, amount: 1 },
          { price: 0, amount: 2 }
        ],
        true
      )
      yield createBookChange([{ price: -50, amount: 0.8 }], [])
    }

    const spreadSnapshots = []
    for await (const message of compute(spreadMessages(), computeBookSnapshots({ depth: 2, grouping: 20, interval: 0 }))) {
      if (message.type === 'book_snapshot') spreadSnapshots.push(message)
    }

    assert.deepStrictEqual(
      spreadSnapshots.map(({ bids, asks }) => ({ bids, asks })),
      [
        {
          bids: [
            { price: -60, amount: 0.5 },
            { price: -80, amount: 1 }
          ],
          asks: [
            { price: 0, amount: 3 },
            { price: undefined, amount: undefined }
          ]
        },
        {
          bids: [
            { price: -60, amount: 1 },
            { price: -80, amount: 1 }
          ],
          asks: [
            { price: 0, amount: 3 },
            { price: undefined, amount: undefined }
          ]
        }
      ]
    )

    const boundaryMessages = async function* (): AsyncIterableIterator<BookChange> {
      yield createBookChange(
        [
          { price: 0.29, amount: 1 },
          { price: 0.28, amount: 2 }
        ],
        [
          { price: -0.29, amount: 3 },
          { price: -0.28, amount: 4 }
        ],
        true
      )
    }

    const boundarySnapshots = []
    for await (const message of compute(boundaryMessages(), computeBookSnapshots({ depth: 2, grouping: 0.01, interval: 0 }))) {
      if (message.type === 'book_snapshot') {
        boundarySnapshots.push(message)
      }
    }

    assert.deepStrictEqual(boundarySnapshots[0].bids, [
      { price: 0.29, amount: 1 },
      { price: 0.28, amount: 2 }
    ])
    assert.deepStrictEqual(boundarySnapshots[0].asks, [
      { price: -0.29, amount: 3 },
      { price: -0.28, amount: 4 }
    ])
  })

  test('coalesced mixed interval, zero-interval, grouped, and trade bar computables match independent instances in both orders', async () => {
    let seed = 0x9e3779b9
    const nextRandom = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed
    }

    const input: (BookChange | Trade | { type: 'disconnect'; exchange: 'bitmex'; localTimestamp: Date; symbols: string[] })[] = []
    let timestampMs = Date.parse('2026-07-01T00:00:00.000Z')
    const pushSnapshot = (symbol: string) => {
      timestampMs += 35
      input.push({
        type: 'book_change',
        exchange: 'bitmex',
        symbol,
        isSnapshot: true,
        bids: Array.from({ length: 30 }, (_, index) => ({ price: 1000 - index * 0.5, amount: 1 + (nextRandom() % 10) })),
        asks: Array.from({ length: 30 }, (_, index) => ({ price: 1001 + index * 0.5, amount: 1 + (nextRandom() % 10) })),
        timestamp: new Date(timestampMs),
        localTimestamp: new Date(timestampMs)
      })
    }

    pushSnapshot('BTC')
    pushSnapshot('ETH')
    for (let step = 0; step < 250; step++) {
      timestampMs += 25 + (nextRandom() % 80)
      if (step === 120) {
        input.push({ type: 'disconnect', exchange: 'bitmex', localTimestamp: new Date(timestampMs), symbols: [] })
        pushSnapshot('BTC')
        pushSnapshot('ETH')
        continue
      }
      const symbol = nextRandom() % 2 === 0 ? 'BTC' : 'ETH'
      if (step % 5 === 0) {
        input.push({
          type: 'trade',
          exchange: 'bitmex',
          symbol,
          id: `t-${step}`,
          price: 1000 + (nextRandom() % 5),
          amount: 1 + (nextRandom() % 10),
          side: nextRandom() % 2 === 0 ? 'buy' : 'sell',
          timestamp: new Date(timestampMs),
          localTimestamp: new Date(timestampMs)
        })
        continue
      }
      const isCrossed = nextRandom() % 12 === 0
      const bids: BookChange['bids'] = isCrossed
        ? [{ price: 1004, amount: 3 }]
        : [{ price: 1000 - (nextRandom() % 28) * 0.5, amount: nextRandom() % 3 === 0 ? 0 : 1 + (nextRandom() % 20) }]
      const asks: BookChange['asks'] = isCrossed
        ? []
        : [{ price: 1001 + (nextRandom() % 28) * 0.5, amount: nextRandom() % 3 === 0 ? 0 : 1 + (nextRandom() % 20) }]
      input.push({
        type: 'book_change',
        exchange: 'bitmex',
        symbol,
        isSnapshot: false,
        bids,
        asks,
        timestamp: new Date(timestampMs),
        localTimestamp: new Date(timestampMs)
      })
    }

    const toStream = async function* () {
      for (const message of input) {
        yield message
      }
    }
    const noopFactory = () => ({ sourceDataTypes: [] as string[], *compute() {} })

    const factoryOrders = [
      [
        computeBookSnapshots({ depth: 25, interval: 100, name: 'snap_25_100ms', removeCrossedLevels: true }),
        computeBookSnapshots({ depth: 1, interval: 0, name: 'quotes', removeCrossedLevels: true }),
        computeBookSnapshots({ depth: 2, interval: 100, grouping: 2, name: 'grouped_100ms', removeCrossedLevels: true }),
        computeBookSnapshots({ depth: 5, interval: 0, name: 'snap_5', removeCrossedLevels: true }),
        computeTradeBars({ kind: 'time', interval: 200, name: 'bars_200ms' })
      ],
      [
        computeBookSnapshots({ depth: 1, interval: 0, name: 'quotes', removeCrossedLevels: true }),
        computeBookSnapshots({ depth: 2, interval: 0, grouping: 2, name: 'grouped_0ms' }),
        computeBookSnapshots({ depth: 25, interval: 100, name: 'snap_25_100ms', removeCrossedLevels: true }),
        computeTradeBars({ kind: 'time', interval: 200, name: 'bars_200ms' })
      ]
    ]

    for (const factories of factoryOrders) {
      const coalesced = []
      for await (const message of compute(toStream(), ...factories)) {
        coalesced.push(message)
      }

      const uncoalescedFactories = factories.flatMap((factory) => [factory, noopFactory])
      const uncoalesced = []
      for await (const message of compute(toStream(), ...uncoalescedFactories)) {
        uncoalesced.push(message)
      }

      assert.deepStrictEqual(coalesced, uncoalesced)
    }

    // Custom book_change computable between two book snapshot factories keeps exact emission order.
    const markerFactory = () => ({
      sourceDataTypes: ['book_change'],
      *compute(message: any) {
        yield { ...message, type: 'custom_marker' }
      }
    })
    const ordered: string[] = []
    const singleSnapshotStream = async function* () {
      yield createBookChange([{ price: 100, amount: 1 }], [{ price: 101, amount: 2 }], true)
    }
    for await (const message of compute(
      singleSnapshotStream(),
      computeBookSnapshots({ depth: 1, interval: 0, name: 'first' }),
      markerFactory,
      computeBookSnapshots({ depth: 2, interval: 0, name: 'second' })
    )) {
      ordered.push(message.type === 'book_snapshot' ? message.name : message.type)
    }
    assert.deepStrictEqual(ordered, ['book_change', 'first', 'custom_marker', 'second'])
  })
})
