import { describe, test } from 'node:test'
import type { Liquidation } from '../dist/index.js'
import { uniqueLiquidationsOnly } from '../dist/index.js'
import { assert } from './assertions.ts'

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
    const withoutId = { ...bybit('2021-06-01T00:00:50.139Z'), id: undefined }

    const unique = [bybit('2021-06-01T00:00:50.139Z'), bitfinex('2019-11-01T11:48:00.439Z', 9270.350148960615, 39.23385181), withoutId]
    const messages = [
      ...unique,
      bybit('2021-06-01T00:00:58.140Z'),
      bitfinex('2019-11-01T11:51:27.623Z', 9265.783437918522, 40.08541987),
      withoutId,
      bybit('2021-06-01T01:25:19.566Z')
    ]

    assert.deepStrictEqual(messages.filter(uniqueLiquidationsOnly()), [...unique, messages[4], messages[5]])
  })
})
