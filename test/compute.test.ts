import { describe, test } from 'node:test'
import { assert, snapshot } from './assertions.ts'
import { compute, computeBookSnapshots, computeTradeBars } from '../dist/index.js'
import type { BookChange, Trade, Disconnect } from '../dist/index.js'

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

describe('compute(messages, types)', () => {
  test('should compute correct trade bars based on provided messages', async () => {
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
      computeTradeBars({ kind: 'volume', interval: 2000, name: 'trade_bar_2kvol' })
    )
    const bufferedMessages = []

    for await (const message of withComputedTypes) {
      bufferedMessages.push(message)
    }

    snapshot(bufferedMessages)
  })

  test('should produce correct book snapshots based on provided messages', async () => {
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
      computeBookSnapshots({ depth: 1, interval: 0, name: 'quotes' })
    )

    const bufferedMessages = []

    for await (const message of withComputedTypes) {
      bufferedMessages.push(message)
    }

    snapshot(bufferedMessages)
  })

  test('keeps price levels isolated between shared book snapshot computables', async () => {
    const messages = async function* (): AsyncIterableIterator<BookChange> {
      yield {
        type: 'book_change',
        exchange: 'bitmex',
        isSnapshot: true,
        asks: [{ price: 101, amount: 2 }],
        bids: [{ price: 100, amount: 1 }],
        localTimestamp: new Date('2019-08-01T00:00:00.132Z'),
        timestamp: new Date('2019-08-01T00:00:00.132Z'),
        symbol: 'XBTUSD'
      }
    }

    const computed = compute(
      messages(),
      computeBookSnapshots({ depth: 1, interval: 0, name: 'depth_1' }),
      computeBookSnapshots({ depth: 2, interval: 0, name: 'depth_2' })
    )
    let depth1BestBid: object | undefined

    for await (const message of computed) {
      if (message.type !== 'book_snapshot') continue

      if (message.name === 'depth_1') {
        depth1BestBid = message.bids[0]
        ;(depth1BestBid as any).amount = 999
      } else {
        assert.notStrictEqual(message.bids[0], depth1BestBid)
        assert.strictEqual(message.bids[0].amount, 1)
      }
    }
  })

  test('does not expose internal context to custom computable factories', async () => {
    let factoryArgumentsCount = -1
    const customFactory = function () {
      factoryArgumentsCount = arguments.length
      return {
        sourceDataTypes: [],
        *compute() {}
      }
    }
    const messages = async function* (): AsyncIterableIterator<BookChange> {
      yield createBookChange([], [], true)
    }

    for await (const _ of compute(messages(), customFactory)) {
    }

    assert.strictEqual(factoryArgumentsCount, 0)
  })

  test('keeps grouped snapshots correct across outside, boundary, and refill changes', async () => {
    const messages = async function* (): AsyncIterableIterator<BookChange> {
      yield createBookChange(
        [
          { price: 10.9, amount: 1 },
          { price: 10.4, amount: 2 },
          { price: 9.9, amount: 3 }
        ],
        [
          { price: 11.1, amount: 4 },
          { price: 11.6, amount: 5 },
          { price: 12.1, amount: 6 }
        ],
        true
      )
      yield createBookChange([{ price: 9.9, amount: 4 }], [{ price: 12.1, amount: 7 }])
      yield createBookChange([{ price: 10.4, amount: 8 }], [{ price: 11.6, amount: 9 }])
      yield createBookChange([{ price: 10.4, amount: 0 }], [{ price: 11.6, amount: 0 }])
      yield createBookChange([{ price: 9.9, amount: 0 }], [{ price: 12.1, amount: 0 }])
      yield createBookChange([{ price: 9.4, amount: 10 }], [{ price: 12.6, amount: 11 }])
    }

    const computed = compute(
      messages(),
      computeBookSnapshots({ depth: 2, grouping: 0.5, interval: 0, name: 'top_2' }),
      computeBookSnapshots({ depth: 4, grouping: 0.5, interval: 0, name: 'full_depth' })
    )
    const snapshots = []
    for await (const message of computed) {
      if (message.type === 'book_snapshot') snapshots.push(message)
    }

    const top2 = snapshots.filter((snapshot) => snapshot.name === 'top_2')
    const fullDepth = snapshots.filter((snapshot) => snapshot.name === 'full_depth')
    const fullTop2 = top2.filter((snapshot) => snapshot.bids[1].price !== undefined && snapshot.asks[1].price !== undefined)
    assert.deepStrictEqual(
      fullTop2.map((snapshot) => snapshot.bids[1]),
      [
        { price: 10, amount: 2 },
        { price: 10, amount: 8 },
        { price: 9.5, amount: 4 },
        { price: 9, amount: 10 }
      ]
    )
    assert.deepStrictEqual(
      fullTop2.map((snapshot) => snapshot.asks[1]),
      [
        { price: 12, amount: 5 },
        { price: 12, amount: 9 },
        { price: 12.5, amount: 7 },
        { price: 13, amount: 11 }
      ]
    )
    assert.deepStrictEqual(fullDepth[1].bids.slice(1, 3), [
      { price: 10, amount: 2 },
      { price: 9.5, amount: 4 }
    ])
    assert.deepStrictEqual(fullDepth[1].asks.slice(1, 3), [
      { price: 12, amount: 5 },
      { price: 12.5, amount: 7 }
    ])
  })

  test('clears grouped levels when a book side shrinks', async () => {
    const messages = async function* (): AsyncIterableIterator<BookChange> {
      yield createBookChange(
        [
          { price: 100.9, amount: 1 },
          { price: 99.9, amount: 2 },
          { price: 98.9, amount: 3 }
        ],
        [
          { price: 101.1, amount: 4 },
          { price: 102.1, amount: 5 },
          { price: 103.1, amount: 6 }
        ],
        true
      )
      yield createBookChange(
        [
          { price: 99.9, amount: 0 },
          { price: 98.9, amount: 0 }
        ],
        [
          { price: 102.1, amount: 0 },
          { price: 103.1, amount: 0 }
        ]
      )
      yield createBookChange([{ price: 100.9, amount: 0 }], [{ price: 101.1, amount: 0 }])
    }

    const snapshots = []
    const computed = compute(messages(), computeBookSnapshots({ depth: 3, grouping: 1, interval: 0 }))
    for await (const message of computed) {
      if (message.type === 'book_snapshot') snapshots.push(message)
    }

    const emptyLevel = { price: undefined, amount: undefined }
    assert.deepStrictEqual(
      snapshots.map(({ bids, asks }) => ({ bids, asks })),
      [
        {
          bids: [
            { price: 100, amount: 1 },
            { price: 99, amount: 2 },
            { price: 98, amount: 3 }
          ],
          asks: [
            { price: 102, amount: 4 },
            { price: 103, amount: 5 },
            { price: 104, amount: 6 }
          ]
        },
        {
          bids: [{ price: 100, amount: 1 }, emptyLevel, emptyLevel],
          asks: [{ price: 102, amount: 4 }, emptyLevel, emptyLevel]
        },
        {
          bids: [emptyLevel, emptyLevel, emptyLevel],
          asks: [emptyLevel, emptyLevel, emptyLevel]
        }
      ]
    )
  })

  test('rebuilds both grouped sides when crossed levels are removed', async () => {
    const messages = async function* (): AsyncIterableIterator<BookChange> {
      yield createBookChange(
        [
          { price: 100, amount: 1 },
          { price: 90, amount: 2 }
        ],
        [
          { price: 110, amount: 3 },
          { price: 120, amount: 4 }
        ],
        true
      )
      yield createBookChange([], [{ price: 95, amount: 5 }])
      yield createBookChange([{ price: 115, amount: 6 }], [])
    }

    const snapshots = []
    const computed = compute(messages(), computeBookSnapshots({ depth: 1, grouping: 10, interval: 0, removeCrossedLevels: true }))
    for await (const message of computed) {
      if (message.type === 'book_snapshot') snapshots.push(message)
    }

    assert.deepStrictEqual(
      snapshots.map(({ bids, asks }) => ({ bids, asks })),
      [
        { bids: [{ price: 100, amount: 1 }], asks: [{ price: 110, amount: 3 }] },
        { bids: [{ price: 90, amount: 2 }], asks: [{ price: 100, amount: 5 }] },
        { bids: [{ price: 110, amount: 6 }], asks: [{ price: 120, amount: 4 }] }
      ]
    )
  })

  test('computes time bars from out-of-order trade timestamps', async () => {
    const messages = async function* (): AsyncIterableIterator<Trade> {
      yield {
        id: undefined,
        type: 'trade',
        symbol: 'CRV-USD',
        exchange: 'dydx',
        price: 0.3394,
        amount: 1273,
        side: 'buy',
        timestamp: new Date('2024-06-23T03:05:59.988Z'),
        localTimestamp: new Date('2024-06-23T03:06:00.158521Z')
      }
      yield {
        id: undefined,
        type: 'trade',
        symbol: 'CRV-USD',
        exchange: 'dydx',
        price: 0.3387,
        amount: 65,
        side: 'buy',
        timestamp: new Date('2024-06-23T03:05:59.981Z'),
        localTimestamp: new Date('2024-06-23T03:06:00.173614Z')
      }
      yield {
        id: undefined,
        type: 'trade',
        symbol: 'CRV-USD',
        exchange: 'dydx',
        price: 0.3387,
        amount: 65,
        side: 'buy',
        timestamp: new Date('2024-06-23T03:06:01.981Z'),
        localTimestamp: new Date('2024-06-23T03:06:02.173614Z')
      }
    }

    const withComputedTypes = compute(messages(), computeTradeBars({ kind: 'time', interval: 60 * 1000, name: 'trade_bar_1_minute' }))

    const bufferedMessages = []

    for await (const message of withComputedTypes) {
      bufferedMessages.push(message)
    }

    snapshot(bufferedMessages)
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

  test('zero-interval multi-depth book snapshots match standalone computables across deep books, crossed levels, and disconnects', async () => {
    let seed = 0x51a7f123
    const nextRandom = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed
    }

    const input: (BookChange | Trade | { type: 'disconnect'; exchange: 'bitmex'; localTimestamp: Date; symbols: string[] })[] = []
    let timestampMs = Date.parse('2026-07-01T00:00:00.000Z')
    const symbols = ['SYM-A', 'SYM-B']

    const pushSnapshot = (symbol: string) => {
      timestampMs += 10
      const bids = Array.from({ length: 40 }, (_, index) => ({ price: 1000 - index * 0.5, amount: 1 + (nextRandom() % 20) }))
      const asks = Array.from({ length: 40 }, (_, index) => ({ price: 1001 + index * 0.5, amount: 1 + (nextRandom() % 20) }))
      input.push({
        type: 'book_change',
        exchange: 'bitmex',
        symbol,
        isSnapshot: true,
        bids,
        asks,
        timestamp: new Date(timestampMs),
        localTimestamp: new Date(timestampMs)
      })
    }

    // Update before initial snapshot must be ignored
    input.push({
      type: 'book_change',
      exchange: 'bitmex',
      symbol: 'SYM-A',
      isSnapshot: false,
      bids: [{ price: 999, amount: 1 }],
      asks: [],
      timestamp: new Date(timestampMs),
      localTimestamp: new Date(timestampMs)
    })

    for (const symbol of symbols) {
      pushSnapshot(symbol)
    }

    for (let step = 0; step < 300; step++) {
      timestampMs += 5
      if (step === 150) {
        input.push({ type: 'disconnect', exchange: 'bitmex', localTimestamp: new Date(timestampMs), symbols: [] })
        for (const symbol of symbols) {
          pushSnapshot(symbol)
        }
        continue
      }
      if (step % 17 === 0) {
        input.push({
          type: 'trade',
          exchange: 'bitmex',
          symbol: symbols[step % symbols.length],
          id: `t-${step}`,
          price: 1000,
          amount: 1,
          side: 'buy',
          timestamp: new Date(timestampMs),
          localTimestamp: new Date(timestampMs)
        })
        continue
      }

      const symbol = symbols[nextRandom() % symbols.length]
      const mode = nextRandom() % 10
      const bids: BookChange['bids'] = []
      const asks: BookChange['asks'] = []
      if (mode === 0) {
        // Crossed update
        bids.push({ price: 1005, amount: 2 })
      } else if (mode < 4) {
        // Deep level outside top-25 boundary
        bids.push({ price: 970 - (nextRandom() % 10) * 0.5, amount: nextRandom() % 3 === 0 ? 0 : 1 + (nextRandom() % 10) })
        asks.push({ price: 1030 + (nextRandom() % 10) * 0.5, amount: nextRandom() % 3 === 0 ? 0 : 1 + (nextRandom() % 10) })
      } else {
        // Active levels inside top-25 (including deletes and updates)
        const changesCount = 1 + (nextRandom() % 3)
        for (let changeIndex = 0; changeIndex < changesCount; changeIndex++) {
          const isBid = nextRandom() % 2 === 0
          const price = isBid ? 1000 - (nextRandom() % 30) * 0.5 : 1001 + (nextRandom() % 30) * 0.5
          const amount = nextRandom() % 3 === 0 ? 0 : 1 + (nextRandom() % 50)
          ;(isBid ? bids : asks).push({ price, amount })
        }
      }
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

    let coalescedCrossedCount = 0
    const onCoalescedCrossed = () => coalescedCrossedCount++
    const coalescedMessages = []
    for await (const message of compute(
      toStream(),
      computeBookSnapshots({
        depth: 1,
        interval: 0,
        name: 'quotes',
        removeCrossedLevels: true,
        onCrossedLevelRemoved: onCoalescedCrossed
      }),
      computeBookSnapshots({
        depth: 5,
        interval: 0,
        name: 'book_snapshot_5',
        removeCrossedLevels: true,
        onCrossedLevelRemoved: onCoalescedCrossed
      }),
      computeBookSnapshots({
        depth: 25,
        interval: 0,
        name: 'book_snapshot_25',
        removeCrossedLevels: true,
        onCrossedLevelRemoved: onCoalescedCrossed
      })
    )) {
      coalescedMessages.push(message)
    }

    // Separating book snapshot factories with a custom computable prevents coalescing and exercises standalone 1-view groups.
    let independentCrossedCount = 0
    const onIndependentCrossed = () => independentCrossedCount++
    const noopFactory = () => ({ sourceDataTypes: [] as string[], *compute() {} })
    const independentMessages = []
    for await (const message of compute(
      toStream(),
      computeBookSnapshots({
        depth: 1,
        interval: 0,
        name: 'quotes',
        removeCrossedLevels: true,
        onCrossedLevelRemoved: onIndependentCrossed
      }),
      noopFactory,
      computeBookSnapshots({
        depth: 5,
        interval: 0,
        name: 'book_snapshot_5',
        removeCrossedLevels: true,
        onCrossedLevelRemoved: onIndependentCrossed
      }),
      noopFactory,
      computeBookSnapshots({
        depth: 25,
        interval: 0,
        name: 'book_snapshot_25',
        removeCrossedLevels: true,
        onCrossedLevelRemoved: onIndependentCrossed
      })
    )) {
      independentMessages.push(message)
    }

    assert.strictEqual(coalescedCrossedCount, independentCrossedCount)
    assert.ok(coalescedCrossedCount > 0)
    assert.deepStrictEqual(coalescedMessages, independentMessages)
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
        computeBookSnapshots({ depth: 2, interval: 0, grouping: 2, name: 'grouped_0ms', removeCrossedLevels: true }),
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

  test('handles fractional depth without throwing', async () => {
    const messages = async function* (): AsyncIterableIterator<BookChange> {
      yield createBookChange([{ price: 100, amount: 1 }], [{ price: 101, amount: 2 }], true)
    }

    const fractionalSnapshots = []
    for await (const message of compute(messages(), computeBookSnapshots({ depth: 1.5, interval: 0, name: 'frac' }))) {
      if (message.type === 'book_snapshot') {
        fractionalSnapshots.push(message)
      }
    }
    assert.strictEqual(fractionalSnapshots[0].bids.length, 2)
  })

  test('deduplicates crossed-level callbacks across non-contiguous book snapshot factories', async () => {
    let crossedCalls = 0
    const onCrossed = () => crossedCalls++
    const separatorFactory = () => ({
      sourceDataTypes: ['book_change'],
      *compute() {}
    })
    const crossStream = async function* (): AsyncIterableIterator<BookChange> {
      yield { ...createBookChange([{ price: 100, amount: 1 }], [{ price: 101, amount: 2 }], true), timestamp: new Date(0) }
      yield { ...createBookChange([{ price: 102, amount: 3 }], [], false), timestamp: new Date(50) }
    }
    for await (const _ of compute(
      crossStream(),
      computeBookSnapshots({ depth: 1, interval: 0, removeCrossedLevels: true, onCrossedLevelRemoved: onCrossed }),
      separatorFactory,
      computeBookSnapshots({ depth: 5, interval: 0, removeCrossedLevels: true, onCrossedLevelRemoved: onCrossed })
    )) {
    }
    assert.strictEqual(crossedCalls, 1)
  })

  test('preserves output order when trade bars sit between book snapshot factories', async () => {
    const stream = async function* (): AsyncIterableIterator<BookChange | Trade> {
      yield { ...createBookChange([{ price: 100, amount: 1 }], [{ price: 101, amount: 2 }], true), timestamp: new Date(0) }
      yield {
        type: 'trade',
        exchange: 'bitmex',
        symbol: 'XBTUSD',
        id: '1',
        price: 100.5,
        amount: 2,
        side: 'buy',
        timestamp: new Date(500),
        localTimestamp: new Date(500)
      }
      yield { ...createBookChange([{ price: 100, amount: 3 }], [], false), timestamp: new Date(600) }
      yield {
        type: 'trade',
        exchange: 'bitmex',
        symbol: 'XBTUSD',
        id: '2',
        price: 101,
        amount: 4,
        side: 'buy',
        timestamp: new Date(1500),
        localTimestamp: new Date(1500)
      }
    }

    const emitted: string[] = []
    for await (const message of compute(
      stream(),
      computeBookSnapshots({ depth: 1, interval: 0, name: 'quote', removeCrossedLevels: true }),
      computeTradeBars({ kind: 'time', interval: 1000, name: 'trade_bar_1s' }),
      computeBookSnapshots({ depth: 5, interval: 0, name: 'book_snapshot_5', removeCrossedLevels: true })
    )) {
      emitted.push(message.type === 'book_snapshot' || message.type === 'trade_bar' ? message.name : message.type)
    }

    assert.deepStrictEqual(emitted, [
      'book_change',
      'quote',
      'book_snapshot_5',
      'trade',
      'book_change',
      'quote',
      'book_snapshot_5',
      'trade',
      'trade_bar_1s'
    ])
  })

  test('supports spread-wrapped and compute-decorated book snapshot factories', async () => {
    const spreadWrappedFactory = () => {
      const inner = computeBookSnapshots({ depth: 1, interval: 0 })()
      return {
        ...inner,
        *compute(message: any) {
          for (const snapshot of inner.compute(message)) {
            yield { ...snapshot, name: 'spread_wrapped' }
          }
        }
      }
    }
    const mutatedFactory = () => {
      const inner = computeBookSnapshots({ depth: 1, interval: 0 })()
      const originalCompute = inner.compute.bind(inner)
      inner.compute = function* (message) {
        for (const snapshot of originalCompute(message)) {
          yield { ...snapshot, name: 'decorated_name' }
        }
      }
      return inner
    }
    const singleSnapshotStream = async function* () {
      yield createBookChange([{ price: 100, amount: 1 }], [{ price: 101, amount: 2 }], true)
    }

    const names: string[] = []
    for await (const message of compute(singleSnapshotStream(), spreadWrappedFactory, mutatedFactory)) {
      if (message.type === 'book_snapshot') {
        names.push(message.name)
      }
    }
    assert.deepStrictEqual(names, ['spread_wrapped', 'decorated_name'])
  })

  test('defers grouped interval re-aggregation until bucket close across multiple intra-bucket updates and reverts', async () => {
    const stream = async function* (): AsyncIterableIterator<BookChange> {
      // Bucket 0: initial snapshot
      yield { ...createBookChange([{ price: 100.4, amount: 1 }], [{ price: 101.2, amount: 2 }], true), timestamp: new Date(10) }
      // Bucket 1: first update marks bucket dirty, later updates defer re-aggregation (including a revert on bids)
      yield { ...createBookChange([{ price: 100.4, amount: 5 }], [], false), timestamp: new Date(110) }
      yield { ...createBookChange([{ price: 100.6, amount: 3 }], [{ price: 101.8, amount: 4 }], false), timestamp: new Date(140) }
      yield {
        ...createBookChange(
          [
            { price: 100.4, amount: 1 },
            { price: 100.6, amount: 0 }
          ],
          [],
          false
        ),
        timestamp: new Date(180)
      }
      // Bucket 2: closes bucket 1 with bid reverted to 1 and ask aggregated to 6
      yield { ...createBookChange([{ price: 99.5, amount: 7 }], [], false), timestamp: new Date(220) }
      // Bucket 3: closes bucket 2 with second bid level added
      yield { ...createBookChange([], [], false), timestamp: new Date(320) }
    }

    const emitted: { timestamp: number; bids: any[]; asks: any[] }[] = []
    for await (const message of compute(
      stream(),
      computeBookSnapshots({ depth: 2, grouping: 1, interval: 100, removeCrossedLevels: true })
    )) {
      if (message.type === 'book_snapshot') {
        emitted.push({ timestamp: message.timestamp.valueOf(), bids: message.bids, asks: message.asks })
      }
    }

    assert.deepStrictEqual(emitted, [
      {
        timestamp: 10,
        bids: [
          { price: 100, amount: 1 },
          { price: undefined, amount: undefined }
        ],
        asks: [
          { price: 102, amount: 2 },
          { price: undefined, amount: undefined }
        ]
      },
      {
        timestamp: 200,
        bids: [
          { price: 100, amount: 1 },
          { price: undefined, amount: undefined }
        ],
        asks: [
          { price: 102, amount: 6 },
          { price: undefined, amount: undefined }
        ]
      },
      {
        timestamp: 300,
        bids: [
          { price: 100, amount: 1 },
          { price: 99, amount: 7 }
        ],
        asks: [
          { price: 102, amount: 6 },
          { price: undefined, amount: undefined }
        ]
      }
    ])
  })

  test('emits closed bucket snapshot before crossed-level callback and clears publication state before yield', async () => {
    const events: string[] = []
    const stream = async function* (): AsyncIterableIterator<BookChange> {
      yield { ...createBookChange([{ price: 100, amount: 1 }], [{ price: 101, amount: 2 }], true), timestamp: new Date(0) }
      yield { ...createBookChange([{ price: 100, amount: 5 }], [], false), timestamp: new Date(50) }
      yield { ...createBookChange([{ price: 105, amount: 3 }], [], false), timestamp: new Date(101) }
    }

    for await (const message of compute(
      stream(),
      computeBookSnapshots({
        depth: 1,
        interval: 100,
        removeCrossedLevels: true,
        onCrossedLevelRemoved: () => events.push('callback')
      })
    )) {
      if (message.type === 'book_snapshot') {
        events.push(`snapshot:${message.timestamp.valueOf()}`)
      }
    }
    assert.deepStrictEqual(events, ['snapshot:0', 'snapshot:100', 'callback'])

    // Early iterator return after the initial snapshot must not re-emit the same snapshot on an empty delta
    for (const grouping of [undefined, 1]) {
      const computable = computeBookSnapshots({ depth: 1, interval: 100, grouping })()
      const firstIter = computable.compute({
        ...createBookChange([{ price: 100, amount: 1 }], [{ price: 101, amount: 2 }], true),
        timestamp: new Date(0)
      })
      assert.strictEqual(firstIter.next().done, false)
      firstIter.return?.()
      const nextSnapshots = Array.from(
        computable.compute({
          ...createBookChange([], [], false),
          timestamp: new Date(50)
        })
      )
      assert.strictEqual(nextSnapshots.length, 0)
    }
  })

  test('snapshots options at computeBookSnapshots factory creation time', async () => {
    const options = { depth: 1, interval: 0 }
    const factory = computeBookSnapshots(options)
    options.depth = 2

    const change = createBookChange(
      [
        { price: 100, amount: 1 },
        { price: 99, amount: 2 }
      ],
      [{ price: 101, amount: 3 }],
      true
    )

    const [directSnapshot] = Array.from(factory().compute(change))
    const stream = async function* (): AsyncIterableIterator<BookChange> {
      yield change
    }
    const computedSnapshots = []
    for await (const message of compute(stream(), factory)) {
      if (message.type === 'book_snapshot') {
        computedSnapshots.push(message)
      }
    }

    assert.strictEqual(directSnapshot.depth, 1)
    assert.strictEqual(directSnapshot.bids.length, 1)
    assert.strictEqual(computedSnapshots.length, 1)
    assert.strictEqual(computedSnapshots[0].depth, 1)
    assert.strictEqual(computedSnapshots[0].bids.length, 1)
  })
})

describe('compute disconnects', () => {
  const localTimestamp = new Date('2026-12-14T00:00:00Z')
  const eth = { exchange: 'okex', symbol: 'ETH-USDT' } as const
  const btc = { exchange: 'okex', symbol: 'BTC-USDT' } as const
  const other = { exchange: 'coinbase', symbol: 'ETH-USDT' } as const
  const streams = [eth, btc, other]
  const disconnect: Disconnect = { type: 'disconnect', exchange: 'okex', localTimestamp, symbols: [eth.symbol] }

  async function check(marker: Disconnect, bars: typeof streams, books: typeof streams) {
    async function* feed(): AsyncIterableIterator<Trade | BookChange | Disconnect> {
      for (const isSnapshot of [true, false]) {
        if (!isSnapshot) yield marker
        for (const stream of streams) {
          const base = { ...stream, timestamp: localTimestamp, localTimestamp }
          yield { ...base, type: 'trade', price: 100, amount: 2, id: undefined, side: 'buy' }
          const book: BookChange & { name: string } = {
            ...base,
            type: 'book_change',
            name: 'level2',
            isSnapshot,
            bids: [{ price: 100, amount: isSnapshot ? 1 : 2 }],
            asks: []
          }
          yield book
        }
      }
    }
    const output = await Array.fromAsync(
      compute(feed(), computeTradeBars({ kind: 'tick', interval: 2 }), computeBookSnapshots({ depth: 1, interval: 0 }))
    )
    const after = output.slice(output.indexOf(marker) + 1)
    assert.deepStrictEqual(
      after.filter((m) => m.type === 'trade_bar').map(({ exchange, symbol }) => ({ exchange, symbol })),
      bars
    )
    assert.deepStrictEqual(
      after.filter((m) => m.type === 'book_snapshot').map(({ exchange, symbol }) => ({ exchange, symbol })),
      books
    )
  }

  // Disconnect symbols are exchange-native names, so casing differs from the normalized symbol.
  test('trade gaps reset only the affected bar', () =>
    check({ ...disconnect, symbols: ['eth-usdt'], dataType: 'trade' }, [btc, other], streams))
  test('book gaps reset only the affected named book', () => check({ ...disconnect, dataType: 'book_change' }, streams, [btc, other]))
  test('whole-channel gaps preserve other data types and exchanges', () =>
    check({ ...disconnect, symbols: undefined, dataType: 'book_change' }, streams, [other]))
  test('gaps without a data type reset every computable of the symbol', () => check(disconnect, [btc, other], [btc, other]))
  test('gaps without symbols or a data type reset the exchange', () => check({ ...disconnect, symbols: undefined }, [other], [other]))
  test('real-time gaps for all requested symbols reset the exchange', () => check({ ...disconnect, symbols: [] }, [other], [other]))
})
