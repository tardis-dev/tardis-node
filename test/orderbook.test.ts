import { describe, test } from 'node:test'
import { OrderBook } from '../dist/index.js'
import { assert } from './assertions.ts'

describe('orderbook', () => {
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

    // Some exchanges send the worst level first and levels without an amount.
    update(
      Array.from({ length: 25 }, (_, index) => ({ price: 176 + index, amount: index % 10 })),
      Array.from({ length: 25 }, (_, index) => ({ price: 225 - index, amount: index % 10 })),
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

    // Equal best prices are crossed too.
    update([], [{ price: 103, amount: 7 }])

    assert.deepStrictEqual(Array.from(orderBook.bids()), [])
    assert.deepStrictEqual(Array.from(orderBook.asks()), [{ price: 103, amount: 7 }])
  })
})
