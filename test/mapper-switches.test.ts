import { afterEach, beforeEach, describe, test } from 'node:test'
import { assert } from './assertions.ts'
import { normalizeBookChanges, normalizeBookTickers, normalizeOptionsSummary, normalizeTrades } from '../dist/index.js'

const originalEnv = {
  OKX_API_KEY: process.env.OKX_API_KEY,
  OKX_API_VIP_5: process.env.OKX_API_VIP_5,
  OKX_API_COLO: process.env.OKX_API_COLO,
  OKX_USE_TRADES_CHANNEL: process.env.OKX_USE_TRADES_CHANNEL
}

describe('mapper switches', () => {
  beforeEach(() => {
    delete process.env.OKX_API_KEY
    delete process.env.OKX_API_VIP_5
    delete process.env.OKX_API_COLO
    delete process.env.OKX_USE_TRADES_CHANNEL
  })

  afterEach(() => restoreEnv(originalEnv))

  test('Gate futures replay switches books at the October 21 OBU cutover', () => {
    const switchDate = date('2026-10-21T00:00:00.000Z')
    const beforeSwitch = normalizeBookChanges('gate-io-futures', date('2026-10-20T23:59:59.999Z'))
    const afterSwitch = normalizeBookChanges('gate-io-futures', switchDate)

    assert.deepStrictEqual(normalizeBookChanges.getSwitchDates('gate-io-futures'), [switchDate])
    assert.deepStrictEqual(beforeSwitch.getFilters(['btc_usdt']), [{ channel: 'order_book', symbols: ['BTC_USDT'] }])
    assert.deepStrictEqual(afterSwitch.getFilters(['btc_usdt']), [{ channel: 'obu', symbols: ['BTC_USDT'] }])
    assert.strictEqual(beforeSwitch.canHandle({ channel: 'futures.order_book', event: 'all' }), true)
    assert.strictEqual(beforeSwitch.canHandle({ channel: 'futures.obu', event: 'update' }), false)
  })

  test('Kraken replay switches book ticker channels without changing mixed-case symbols', () => {
    const beforeSwitch = date('2026-07-09T23:59:59.999Z')
    const switchDate = date('2026-07-10T00:00:00.000Z')
    const symbols = ['AAPLx/USD']

    assert.deepStrictEqual(normalizeBookTickers('kraken', beforeSwitch).getFilters(symbols), [{ channel: 'spread', symbols }])
    assert.deepStrictEqual(normalizeBookTickers('kraken', switchDate).getFilters(symbols), [{ channel: 'ticker', symbols }])
  })

  test('Hyperliquid replay switches from l2Book to fastBook on 2026-06-17', () => {
    const switchDate = date('2026-06-17T00:00:00.000Z')
    const beforeSwitch = normalizeBookChanges('hyperliquid', date('2026-06-16T23:59:59.999Z'))
    const afterSwitch = normalizeBookChanges('hyperliquid', switchDate)
    const data = { coin: 'BTC', time: switchDate.valueOf(), levels: [[], []] }

    assert.deepStrictEqual(beforeSwitch.getFilters(['BTC']), [{ channel: 'l2Book', symbols: ['BTC'] }])
    assert.deepStrictEqual(afterSwitch.getFilters(['BTC']), [{ channel: 'fastBook', symbols: ['BTC'] }])
    assert.strictEqual(beforeSwitch.canHandle({ channel: 'l2Book', data }), true)
    assert.strictEqual(afterSwitch.canHandle({ channel: 'l2Book', data }), false)
    assert.strictEqual(afterSwitch.canHandle({ channel: 'l2Book', data: { ...data, fast: true } }), true)
    assert.strictEqual(afterSwitch.canHandle({ channel: 'fastBook', data: { ...data, fast: true } }), true)
  })

  test('Hyperliquid replay switches from fastBook to l2 at the December cutover', () => {
    const switchDate = date('2026-12-14T00:00:00.000Z')
    const beforeSwitch = normalizeBookChanges('hyperliquid', date('2026-12-13T23:59:59.999Z'))
    const afterSwitch = normalizeBookChanges('hyperliquid', switchDate)
    const symbols = ['XYZ:NVDA', '@107', 'KPEPE']
    const apiSymbols = ['xyz:NVDA', '@107', 'kPEPE']

    assert.deepStrictEqual(normalizeBookChanges.getSwitchDates('hyperliquid'), [date('2026-06-17T00:00:00.000Z'), switchDate])
    assert.deepStrictEqual(beforeSwitch.getFilters(symbols), [{ channel: 'fastBook', symbols: apiSymbols }])
    assert.deepStrictEqual(afterSwitch.getFilters(symbols), [{ channel: 'l2', symbols: apiSymbols }])
    assert.strictEqual(beforeSwitch.canHandle({ channel: 'l2' }), false)
    assert.strictEqual(afterSwitch.canHandle({ channel: 'fastBook' }), false)
    assert.strictEqual(afterSwitch.canHandle({ channel: 'l2' }), true)
  })

  test('OKX replay keeps the explicit trades channel override', () => {
    assert.deepStrictEqual(normalizeTrades('okex', date('2023-10-19T00:00:00.000Z')).getFilters(['BTC-USDT']), [
      { channel: 'trades-all', symbols: ['BTC-USDT'] }
    ])

    process.env.OKX_USE_TRADES_CHANNEL = '1'

    assert.deepStrictEqual(normalizeTrades('okex', date('2023-10-19T00:00:00.000Z')).getFilters(['BTC-USDT']), [
      { channel: 'trades', symbols: ['BTC-USDT'] }
    ])
  })

  test('OKX options replay derives the correct instrument families', () => {
    assert.deepStrictEqual(
      normalizeOptionsSummary('okex-options', date('2026-06-17T00:00:00.000Z')).getFilters([
        'SOL-USD_UM-260618-67-C',
        'SOL-USD_UM-260618-67-P'
      ]),
      [
        { channel: 'opt-summary', symbols: ['SOL-USD_UM'] },
        { channel: 'index-tickers', symbols: ['SOL-USD'] },
        { channel: 'tickers', symbols: ['SOL-USD_UM-260618-67-C', 'SOL-USD_UM-260618-67-P'] },
        { channel: 'open-interest', symbols: ['SOL-USD_UM-260618-67-C', 'SOL-USD_UM-260618-67-P'] },
        { channel: 'mark-price', symbols: ['SOL-USD_UM-260618-67-C', 'SOL-USD_UM-260618-67-P'] }
      ]
    )
  })
})

function date(value: string) {
  return new Date(value)
}

function restoreEnv(env: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
}
