import { describe, test } from 'node:test'
import { OrderBook } from '../dist/index.js'
import { assert } from './assertions.ts'

describe('orderbook', () => {
  test('should update levels', () => {
    const orderBook = new OrderBook()
    // update before snapshot
    orderBook.update({
      asks: [
        { price: 200, amount: 20 },
        { price: 120, amount: 1 }
      ],
      bids: [{ price: 119, amount: 20 }],
      exchange: 'binance',
      isSnapshot: false,
      localTimestamp: new Date(),
      timestamp: new Date(),
      symbol: 'BTCUSD',
      type: 'book_change'
    })

    assert.strictEqual(orderBook.bestAsk(), undefined)
    assert.strictEqual(orderBook.bestBid(), undefined)

    // initial snapshot
    orderBook.update({
      asks: [
        { price: 200, amount: 20 },
        { price: 120, amount: 1 }
      ],
      bids: [{ price: 119, amount: 20 }],
      isSnapshot: true,
      localTimestamp: new Date(),
      timestamp: new Date(),
      exchange: 'binance',
      symbol: 'BTCUSD',
      type: 'book_change'
    })

    assert.deepStrictEqual(orderBook.bestAsk(), {
      price: 120,
      amount: 1
    })
    assert.deepStrictEqual(orderBook.bestBid(), {
      price: 119,
      amount: 20
    })

    assert.deepStrictEqual(Array.from(orderBook.asks()), [
      { price: 120, amount: 1 },
      { price: 200, amount: 20 }
    ])
    assert.deepStrictEqual(Array.from(orderBook.bids()), [{ price: 119, amount: 20 }])

    // bids and asks updates
    orderBook.update({
      asks: [
        { price: 201, amount: 2000 },
        { price: 120, amount: 100 }
      ],
      bids: [
        { price: 118, amount: 200 },
        { price: 119, amount: 201 },
        { price: 119.5, amount: 21 }
      ],
      isSnapshot: false,
      localTimestamp: new Date(),
      timestamp: new Date(),
      exchange: 'binance',
      symbol: 'BTCUSD',
      type: 'book_change'
    })

    assert.deepStrictEqual(orderBook.bestAsk(), {
      price: 120,
      amount: 100
    })

    assert.deepStrictEqual(orderBook.bestBid(), {
      price: 119.5,
      amount: 21
    })

    assert.deepStrictEqual(Array.from(orderBook.asks()), [
      { price: 120, amount: 100 },
      { price: 200, amount: 20 },
      { price: 201, amount: 2000 }
    ])
    assert.deepStrictEqual(Array.from(orderBook.bids()), [
      { price: 119.5, amount: 21 },
      { price: 119, amount: 201 },
      { price: 118, amount: 200 }
    ])

    // delete levels
    orderBook.update({
      asks: [{ price: 120, amount: 0 }],
      bids: [{ price: 119, amount: 0 }],
      isSnapshot: false,
      localTimestamp: new Date(),
      timestamp: new Date(),
      exchange: 'binance',
      symbol: 'BTCUSD',
      type: 'book_change'
    })

    assert.deepStrictEqual(orderBook.bestAsk(), {
      price: 200,
      amount: 20
    })

    assert.deepStrictEqual(orderBook.bestBid(), {
      price: 119.5,
      amount: 21
    })

    assert.deepStrictEqual(Array.from(orderBook.asks()), [
      { price: 200, amount: 20 },
      { price: 201, amount: 2000 }
    ])
    assert.deepStrictEqual(Array.from(orderBook.bids()), [
      { price: 119.5, amount: 21 },
      { price: 118, amount: 200 }
    ])

    // update levels
    orderBook.update({
      asks: [
        { price: 200, amount: 20 },
        { price: 201, amount: 100 }
      ],
      bids: [{ price: 118, amount: 201 }],
      isSnapshot: false,
      localTimestamp: new Date(),
      timestamp: new Date(),
      exchange: 'binance',
      symbol: 'BTCUSD',
      type: 'book_change'
    })

    assert.deepStrictEqual(orderBook.bestAsk(), {
      price: 200,
      amount: 20
    })

    assert.deepStrictEqual(orderBook.bestBid(), {
      price: 119.5,
      amount: 21
    })

    assert.deepStrictEqual(Array.from(orderBook.asks()), [
      { price: 200, amount: 20 },
      { price: 201, amount: 100 }
    ])
    assert.deepStrictEqual(Array.from(orderBook.bids()), [
      { price: 119.5, amount: 21 },
      { price: 118, amount: 201 }
    ])

    // another book snapshot
    orderBook.update({
      asks: [
        { price: 200, amount: 200 },
        { price: 120, amount: 100 }
      ],
      bids: [{ price: 119, amount: 200 }],
      isSnapshot: true,
      localTimestamp: new Date(),
      timestamp: new Date(),
      exchange: 'binance',
      symbol: 'BTCUSD',
      type: 'book_change'
    })

    assert.deepStrictEqual(orderBook.bestAsk(), {
      price: 120,
      amount: 100
    })
    assert.deepStrictEqual(orderBook.bestBid(), {
      price: 119,
      amount: 200
    })

    assert.deepStrictEqual(Array.from(orderBook.asks()), [
      { price: 120, amount: 100 },
      { price: 200, amount: 200 }
    ])
    assert.deepStrictEqual(Array.from(orderBook.bids()), [{ price: 119, amount: 200 }])

    // delete for non existing level
    orderBook.update({
      asks: [{ price: 3000, amount: 0 }],
      bids: [],
      isSnapshot: false,
      localTimestamp: new Date(),
      timestamp: new Date(),
      exchange: 'binance',
      symbol: 'BTCUSD',
      type: 'book_change'
    })

    assert.deepStrictEqual(orderBook.bestAsk(), {
      price: 120,
      amount: 100
    })
    assert.deepStrictEqual(orderBook.bestBid(), {
      price: 119,
      amount: 200
    })

    assert.deepStrictEqual(Array.from(orderBook.asks()), [
      { price: 120, amount: 100 },
      { price: 200, amount: 200 }
    ])
    assert.deepStrictEqual(Array.from(orderBook.bids()), [{ price: 119, amount: 200 }])
  })

  test('matches a sorted map across snapshots, updates, and missing deletes', () => {
    const orderBook = new OrderBook()
    const expectedBids = new Map<number, number>()
    const expectedAsks = new Map<number, number>()
    let randomState = 0x12345678

    const nextRandom = () => {
      randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0
      return randomState
    }
    const updateExpected = (levels: { price: number; amount: number }[], expected: Map<number, number>) => {
      for (const level of levels) {
        if (level.amount === 0) {
          expected.delete(level.price)
        } else {
          expected.set(level.price, level.amount)
        }
      }
    }
    const update = (bids: { price: number; amount: number }[], asks: { price: number; amount: number }[], isSnapshot = false) => {
      if (isSnapshot) {
        expectedBids.clear()
        expectedAsks.clear()
      }
      updateExpected(bids, expectedBids)
      updateExpected(asks, expectedAsks)
      orderBook.update({
        asks,
        bids,
        exchange: 'binance',
        isSnapshot,
        localTimestamp: new Date(),
        timestamp: new Date(),
        symbol: 'BTCUSD',
        type: 'book_change'
      })
    }
    const assertBook = () => {
      const bids = [...expectedBids].sort(([priceA], [priceB]) => priceB - priceA).map(([price, amount]) => ({ price, amount }))
      const asks = [...expectedAsks].sort(([priceA], [priceB]) => priceA - priceB).map(([price, amount]) => ({ price, amount }))

      assert.deepStrictEqual(Array.from(orderBook.bids()), bids)
      assert.deepStrictEqual(Array.from(orderBook.asks()), asks)
      assert.deepStrictEqual(orderBook.bestBid(), bids[0])
      assert.deepStrictEqual(orderBook.bestAsk(), asks[0])
    }

    update(
      Array.from({ length: 100 }, (_, index) => ({ price: 100 - index / 2, amount: index + 1 })),
      Array.from({ length: 100 }, (_, index) => ({ price: 101 + index / 2, amount: index + 1 })),
      true
    )

    for (let i = 0; i < 2_000; i++) {
      const bids: { price: number; amount: number }[] = []
      const asks: { price: number; amount: number }[] = []
      const changes = 1 + (nextRandom() % 4)
      for (let change = 0; change < changes; change++) {
        const level = {
          price: 50 + (nextRandom() % 20_000) / 100,
          amount: nextRandom() % 5 === 0 ? 0 : 1 + (nextRandom() % 100_000) / 100
        }
        ;(nextRandom() % 2 === 0 ? bids : asks).push(level)
      }
      update(bids, asks)

      if (i % 50 === 0) {
        assertBook()
      }
    }

    update(
      Array.from({ length: 25 }, (_, index) => ({ price: 200 - index, amount: index + 1 })),
      Array.from({ length: 25 }, (_, index) => ({ price: 201 + index, amount: index + 1 })),
      true
    )
    assertBook()
  })

  test('preserves crossed-level removal and callback behavior', () => {
    let callbackCount = 0
    const orderBook = new OrderBook({
      removeCrossedLevels: true,
      onCrossedLevelRemoved: () => callbackCount++
    })
    const update = (bids: { price: number; amount: number }[], asks: { price: number; amount: number }[], isSnapshot = false) =>
      orderBook.update({
        asks,
        bids,
        exchange: 'binance',
        isSnapshot,
        localTimestamp: new Date(),
        timestamp: new Date(),
        symbol: 'BTCUSD',
        type: 'book_change'
      })

    update(
      [
        { price: 100, amount: 1 },
        { price: 99, amount: 2 }
      ],
      [
        { price: 101, amount: 3 },
        { price: 102, amount: 4 }
      ],
      true
    )
    update([], [{ price: 98, amount: 5 }])

    assert.deepStrictEqual(Array.from(orderBook.bids()), [])
    assert.deepStrictEqual(Array.from(orderBook.asks()), [
      { price: 98, amount: 5 },
      { price: 101, amount: 3 },
      { price: 102, amount: 4 }
    ])
    assert.strictEqual(callbackCount, 2)

    update([{ price: 103, amount: 6 }], [])

    assert.deepStrictEqual(Array.from(orderBook.bids()), [{ price: 103, amount: 6 }])
    assert.deepStrictEqual(Array.from(orderBook.asks()), [])
    assert.strictEqual(callbackCount, 5)
  })

  test('does not invalidate an active iterator when updating an existing level or deleting a missing level', () => {
    const orderBook = new OrderBook()
    const updateAsks = (asks: { price: number; amount: number }[], isSnapshot = false) =>
      orderBook.update({
        asks,
        bids: [],
        exchange: 'binance',
        isSnapshot,
        localTimestamp: new Date(),
        timestamp: new Date(),
        symbol: 'BTCUSD',
        type: 'book_change'
      })

    updateAsks(
      [12, 7, 22, 1, 8, 3, 18, 6, 23, 2, 21, 16].map((price) => ({ price, amount: price })),
      true
    )

    const iteratorDuringUpdate = orderBook.asks()
    assert.deepStrictEqual(
      Array.from({ length: 7 }, () => iteratorDuringUpdate.next().value.price),
      [1, 2, 3, 6, 7, 8, 12]
    )
    updateAsks([{ price: 18, amount: 180 }])
    assert.deepStrictEqual(Array.from(iteratorDuringUpdate), [
      { price: 16, amount: 16 },
      { price: 18, amount: 180 },
      { price: 21, amount: 21 },
      { price: 22, amount: 22 },
      { price: 23, amount: 23 }
    ])

    const iteratorDuringMissingDelete = orderBook.asks()
    assert.deepStrictEqual(
      Array.from({ length: 7 }, () => iteratorDuringMissingDelete.next().value.price),
      [1, 2, 3, 6, 7, 8, 12]
    )
    updateAsks([{ price: 20, amount: 0 }])
    assert.deepStrictEqual(Array.from(iteratorDuringMissingDelete), [
      { price: 16, amount: 16 },
      { price: 18, amount: 180 },
      { price: 21, amount: 21 },
      { price: 22, amount: 22 },
      { price: 23, amount: 23 }
    ])
  })

  test('keeps an active iterator on the snapshot where iteration started', () => {
    const orderBook = new OrderBook()
    const updateAsks = (asks: { price: number; amount: number }[]) =>
      orderBook.update({
        asks,
        bids: [],
        exchange: 'binance',
        isSnapshot: true,
        localTimestamp: new Date(),
        timestamp: new Date(),
        symbol: 'BTCUSD',
        type: 'book_change'
      })

    updateAsks([1, 2, 3, 4].map((price) => ({ price, amount: price })))
    const iterator = orderBook.asks()
    assert.deepStrictEqual(iterator.next().value, { price: 1, amount: 1 })

    updateAsks([10, 11].map((price) => ({ price, amount: price })))

    assert.deepStrictEqual(Array.from(iterator), [
      { price: 2, amount: 2 },
      { price: 3, amount: 3 },
      { price: 4, amount: 4 }
    ])
    assert.deepStrictEqual(Array.from(orderBook.asks()), [
      { price: 10, amount: 10 },
      { price: 11, amount: 11 }
    ])
  })

  test('normalizes unsorted, duplicate, and zero-amount snapshot levels', () => {
    const orderBook = new OrderBook()
    orderBook.update({
      bids: [
        { price: 100, amount: 1 },
        { price: 102, amount: 2 },
        { price: 100, amount: 5 },
        { price: 99, amount: 0 },
        { price: 101, amount: 3 },
        { price: 102, amount: 0 }
      ],
      asks: [
        { price: 105, amount: 4 },
        { price: 103, amount: 2 },
        { price: 104, amount: 0 },
        { price: 103, amount: 7 },
        { price: 106, amount: 1 }
      ],
      exchange: 'binance',
      isSnapshot: true,
      localTimestamp: new Date(),
      timestamp: new Date(),
      symbol: 'BTCUSD',
      type: 'book_change'
    })

    assert.deepStrictEqual(orderBook.bestBid(), { price: 101, amount: 3 })
    assert.deepStrictEqual(orderBook.bestAsk(), { price: 103, amount: 7 })
    assert.deepStrictEqual(Array.from(orderBook.bids()), [
      { price: 101, amount: 3 },
      { price: 100, amount: 5 }
    ])
    assert.deepStrictEqual(Array.from(orderBook.asks()), [
      { price: 103, amount: 7 },
      { price: 105, amount: 4 },
      { price: 106, amount: 1 }
    ])
  })

  test('loads worst-first snapshots and preserves last-value-wins on duplicate zero-amount entries', () => {
    const orderBook = new OrderBook()
    const snapshot = (bids: { price: number; amount: number }[], asks: { price: number; amount: number }[]) =>
      orderBook.update({
        bids,
        asks,
        exchange: 'polymarket',
        isSnapshot: true,
        localTimestamp: new Date(),
        timestamp: new Date(),
        symbol: 'TOKEN',
        type: 'book_change'
      })

    // Multi-page worst-first snapshot (bids ascending, asks descending)
    const bidsWorstFirst = Array.from({ length: 130 }, (_, i) => ({ price: i + 1, amount: i + 10 }))
    const asksWorstFirst = Array.from({ length: 130 }, (_, i) => ({ price: 300 - i, amount: i + 20 }))
    snapshot(bidsWorstFirst, asksWorstFirst)
    assert.deepStrictEqual(Array.from(orderBook.bids()), [...bidsWorstFirst].reverse())
    assert.deepStrictEqual(Array.from(orderBook.asks()), [...asksWorstFirst].reverse())

    // Worst-first with duplicate price followed by zero must remove that level (last value wins)
    snapshot(
      [
        { price: 98, amount: 1 },
        { price: 99, amount: 5 },
        { price: 99, amount: 0 },
        { price: 100, amount: 1 }
      ],
      [
        { price: 103, amount: 1 },
        { price: 102, amount: 5 },
        { price: 102, amount: 0 },
        { price: 101, amount: 1 }
      ]
    )
    assert.deepStrictEqual(Array.from(orderBook.bids()), [
      { price: 100, amount: 1 },
      { price: 98, amount: 1 }
    ])
    assert.deepStrictEqual(Array.from(orderBook.asks()), [
      { price: 101, amount: 1 },
      { price: 103, amount: 1 }
    ])

    // Worst-first with zero followed by non-zero at the same price must keep the later non-zero amount
    snapshot(
      [
        { price: 98, amount: 1 },
        { price: 99, amount: 0 },
        { price: 99, amount: 5 },
        { price: 100, amount: 1 }
      ],
      []
    )
    assert.deepStrictEqual(Array.from(orderBook.bids()), [
      { price: 100, amount: 1 },
      { price: 99, amount: 5 },
      { price: 98, amount: 1 }
    ])
  })

  test('supports lazy snapshot binding and sticky completion', () => {
    const orderBook = new OrderBook()
    const beforeSnapshot = orderBook.bids()
    const emptyExhausted = orderBook.asks()
    assert.deepStrictEqual(emptyExhausted.next(), { value: undefined, done: true })

    orderBook.update({
      bids: [
        { price: 100, amount: 1 },
        { price: 99, amount: 2 }
      ],
      asks: [{ price: 101, amount: 1 }],
      exchange: 'binance',
      isSnapshot: true,
      localTimestamp: new Date(),
      timestamp: new Date(),
      symbol: 'BTCUSD',
      type: 'book_change'
    })

    // Created before snapshot, consumed after snapshot -> observes current snapshot
    assert.deepStrictEqual(beforeSnapshot.next(), { value: { price: 100, amount: 1 }, done: false })
    assert.deepStrictEqual(beforeSnapshot.next(), { value: { price: 99, amount: 2 }, done: false })
    assert.deepStrictEqual(beforeSnapshot.next(), { value: undefined, done: true })
    // Already completed iterator stays done even after new updates
    assert.deepStrictEqual(emptyExhausted.next(), { value: undefined, done: true })

    // Native ES2025 iterator helpers and early close via break / return()
    assert.deepStrictEqual((orderBook.bids() as IteratorObject<unknown>).take(1).toArray(), [{ price: 100, amount: 1 }])

    const earlyClosed = orderBook.bids()
    for (const level of earlyClosed) {
      assert.deepStrictEqual(level, { price: 100, amount: 1 })
      break
    }
    assert.deepStrictEqual(earlyClosed.next(), { value: undefined, done: true })

    const closedBeforeStart = orderBook.bids()
    assert.deepStrictEqual(closedBeforeStart.return?.(), { value: undefined, done: true })
    assert.deepStrictEqual(closedBeforeStart.next(), { value: undefined, done: true })
  })

  test('accepts truthy removeCrossedLevels and keeps clearing crossed levels if callback mutates copies', () => {
    const truthyBook = new OrderBook({ removeCrossedLevels: 1 as any })
    truthyBook.update({
      bids: [{ price: 100, amount: 1 }],
      asks: [{ price: 99, amount: 1 }],
      exchange: 'binance',
      isSnapshot: true,
      localTimestamp: new Date(),
      timestamp: new Date(),
      symbol: 'BTCUSD',
      type: 'book_change'
    })
    assert.strictEqual(truthyBook.bestBid(), undefined)
    assert.deepStrictEqual(truthyBook.bestAsk(), { price: 99, amount: 1 })

    const mutatingBook = new OrderBook({
      removeCrossedLevels: true,
      onCrossedLevelRemoved: (_change, _beforeBid, afterBid) => {
        if (afterBid !== undefined) {
          ;(afterBid as any).price = 1
        }
      }
    })
    mutatingBook.update({
      bids: [
        { price: 103, amount: 1 },
        { price: 102, amount: 1 },
        { price: 100, amount: 1 }
      ],
      asks: [{ price: 101, amount: 1 }],
      exchange: 'binance',
      isSnapshot: true,
      localTimestamp: new Date(),
      timestamp: new Date(),
      symbol: 'BTCUSD',
      type: 'book_change'
    })
    assert.deepStrictEqual(mutatingBook.bestBid(), { price: 100, amount: 1 })
    assert.deepStrictEqual(mutatingBook.bestAsk(), { price: 101, amount: 1 })
  })
})
