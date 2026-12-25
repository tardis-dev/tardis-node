import { describe, test } from 'node:test'
import type { Liquidation, Trade } from '../dist/index.js'
import { uniqueLiquidationsOnly, uniqueTradesOnly } from '../dist/index.js'
import { assert } from './assertions.ts'

describe('uniqueTradesOnly', () => {
  // Crypto.com sent these three fills of one order in one message on 2023-10-01
  const fills = [0.0141, 0.015, 0.04005].map((amount): Trade => ({
    type: 'trade',
    symbol: 'BTC_USD',
    exchange: 'crypto-com',
    id: '4611686018460961473',
    price: 27191.3,
    amount,
    side: 'buy',
    timestamp: new Date('2023-10-01T12:00:00.841Z'),
    localTimestamp: new Date('2023-10-01T12:00:00.844Z')
  }))

  test('keeps fills that share an ID and removes them when they are sent again', () => {
    const duplicates: Trade[] = []
    // some exchanges send the time of the message, so it can change
    const sentAgain = fills.map((fill) => ({
      ...fill,
      timestamp: new Date('2023-10-01T12:00:08.900Z'),
      localTimestamp: new Date('2023-10-01T12:00:09.000Z')
    }))
    const unique = [...fills, ...sentAgain].filter(uniqueTradesOnly({ onDuplicateFound: (trade) => duplicates.push(trade) }))

    assert.deepStrictEqual(unique, fills)
    assert.deepStrictEqual(duplicates, sentAgain)
  })

  test('refreshes repeated fills and evicts the least recently seen fill as the window advances', () => {
    const trades = Array.from({ length: 64 }, (_, i) => ({ ...fills[0], id: String(i) }))
    const [a, b, c] = trades.slice(-3)

    assert.deepStrictEqual([...trades, b, a, b, c].filter(uniqueTradesOnly({ maxWindow: 2 })), [...trades, a, c])
  })

  test('remembers only the last fill for non-positive windows', () => {
    const [a, b] = fills

    for (const maxWindow of [0, -1]) {
      assert.deepStrictEqual([a, a, b, a].filter(uniqueTradesOnly({ maxWindow })), [a, b, a])
    }
  })

  test('skips stale trades', () => {
    const stale = { ...fills[0], localTimestamp: new Date('2023-10-01T12:03:01.000Z') }

    assert.deepStrictEqual([stale, fills[1]].filter(uniqueTradesOnly({ skipStaleOlderThanSeconds: 180 })), [fills[1]])
  })
})

describe('uniqueLiquidationsOnly', () => {
  test('removes only identical liquidations', () => {
    // Bybit returned this liquidation in several REST responses on 2021-06-01
    const bybit = (localTimestamp: string): Liquidation => ({
      type: 'liquidation',
      symbol: 'XRPUSD',
      exchange: 'bybit',
      id: '8739817',
      price: 0.9983,
      amount: 159,
      side: 'sell',
      timestamp: new Date('2021-05-31T16:35:07.679Z'),
      localTimestamp: new Date(localTimestamp)
    })
    // Bitfinex reported this position again on 2019-11-01, with a new time, price and amount
    const bitfinex = (timestamp: string, price: number, amount: number): Liquidation => ({
      type: 'liquidation',
      symbol: 'BTCF0:USTF0',
      exchange: 'bitfinex-derivatives',
      id: '142292916',
      price,
      amount,
      side: 'sell',
      timestamp: new Date(timestamp),
      localTimestamp: new Date(timestamp)
    })
    // two separate orders of 2021-04-01, Binance sends no ID
    const binance = (localTimestamp: string): Liquidation => ({
      type: 'liquidation',
      symbol: 'OGNUSDT',
      exchange: 'binance-futures',
      id: undefined,
      price: 1.8939,
      amount: 17,
      side: 'buy',
      timestamp: new Date('2021-04-01T12:28:59.098Z'),
      localTimestamp: new Date(localTimestamp)
    })

    const unique = [
      bybit('2021-06-01T00:00:50.139Z'),
      bitfinex('2019-11-01T11:48:00.439Z', 9270.350148960615, 39.23385181),
      binance('2021-04-01T12:28:59.171401Z')
    ]
    const messages = [
      ...unique,
      bybit('2021-06-01T00:00:58.140Z'),
      bitfinex('2019-11-01T11:51:27.623Z', 9265.783437918522, 40.08541987),
      binance('2021-04-01T12:28:59.171750Z'),
      bybit('2021-06-01T01:25:19.566Z')
    ]

    assert.deepStrictEqual(messages.filter(uniqueLiquidationsOnly()), [...unique, messages[4], messages[5]])
  })

  test('keeps liquidations that differ only in exchange, symbol or time', () => {
    const liquidation: Liquidation = {
      type: 'liquidation',
      symbol: '1',
      exchange: 'lighter',
      id: '100',
      price: 75000,
      amount: 1,
      side: 'sell',
      timestamp: new Date('2026-06-01T00:00:00.000Z'),
      localTimestamp: new Date('2026-06-01T00:00:00.100Z')
    }
    const microsecondLater = new Date('2026-06-01T00:00:00.000Z')
    microsecondLater.μs = 1
    const messages: Liquidation[] = [
      liquidation,
      { ...liquidation, exchange: 'lighter-rh' },
      { ...liquidation, symbol: '2' },
      { ...liquidation, timestamp: new Date('2026-06-01T00:00:15.000Z') },
      { ...liquidation, timestamp: microsecondLater }
    ]

    assert.deepStrictEqual(messages.filter(uniqueLiquidationsOnly()), messages)
  })

  test('remembers a liquidation as long as it is being repeated', () => {
    const ids = ['a', 'b', 'a', 'c', 'a', 'b']
    const liquidations = ids.map((id): Liquidation => ({
      type: 'liquidation',
      symbol: 'XRPUSD',
      exchange: 'bybit',
      id,
      price: 0.9983,
      amount: 159,
      side: 'sell',
      timestamp: new Date('2021-05-31T16:35:07.679Z'),
      localTimestamp: new Date('2021-06-01T00:00:50.139Z')
    }))

    // b returns because c took its place in a window of 2
    assert.deepStrictEqual(
      liquidations.filter(uniqueLiquidationsOnly({ maxWindow: 2 })).map(({ id }) => id),
      ['a', 'b', 'c', 'b']
    )
  })
})
