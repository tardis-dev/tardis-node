import { describe, test } from 'node:test'
import { createNormalizedSymbolFilter } from '../dist/handy.js'
import { normalizeBookChanges } from '../dist/index.js'
import { assert } from './assertions.ts'
import type { Filter } from '../dist/types.js'

describe('createNormalizedSymbolFilter', () => {
  test('preserves mixed-case exchange symbols while matching normalized aliases', () => {
    const filters: Filter<string>[] = [{ channel: 'trade', symbols: ['AAPLX/USD'] }]
    const filter = createNormalizedSymbolFilter(['AAPLx/USD'], filters)

    assert.strictEqual(filter?.('AAPLx/USD'), true)
    assert.strictEqual(filter?.('AAPLX/USD'), true)
    assert.strictEqual(filter?.('aaplx/usd'), false)
    assert.strictEqual(filter?.('MSFTx/USD'), false)

    const translatedFilter = createNormalizedSymbolFilter(['aaplx/usd'], [{ channel: 'trade', symbols: ['AAPLx/USD'] }])
    assert.strictEqual(translatedFilter?.('AAPLx/USD'), true)

    assert.strictEqual(createNormalizedSymbolFilter(undefined, []), undefined)
    assert.strictEqual(createNormalizedSymbolFilter([], []), undefined)
  })
})

describe('requested symbols', () => {
  // Historical filters compare letter case, so a request has to carry the name the exchange sent.
  const cases = [
    { exchange: 'backpack', date: '2026-12-01', requested: ['kPEPE_USDC_PERP', 'KPEPE_USDC_PERP'], sent: 'kPEPE_USDC_PERP' },
    { exchange: 'backpack', date: '2026-12-01', requested: ['KMNO_USDC_PERP'], sent: 'KMNO_USDC_PERP' },
    { exchange: 'phemex', date: '2026-12-01', requested: ['cSOLUSD', 'CSOLUSD'], sent: 'cSOLUSD' },
    { exchange: 'poloniex', date: '2026-12-04', requested: ['Sophon_USDT', 'SOPHON_USDT'], sent: 'Sophon_USDT' },
    { exchange: 'poloniex', date: '2026-12-04', requested: ['BTC_USDT', 'btc_usdt', 'Btc_USDT'], sent: 'BTC_USDT' },
    { exchange: 'poloniex', date: '2021-12-01', requested: ['USDT_eRSDL'], sent: 'USDT_eRSDL' },
    { exchange: 'delta', date: '2022-06-01', requested: ['AAVEUSDT_24Jun'], sent: 'AAVEUSDT_24Jun' },
    { exchange: 'delta', date: '2022-06-01', requested: ['BTCUSDT', 'btcusdt'], sent: 'BTCUSDT' },
    { exchange: 'coinflex', date: '2021-04-01', requested: ['BTC-Rate-Apr21'], sent: 'BTC-Rate-Apr21' },
    { exchange: 'serum', date: '2022-06-01', requested: ['renBTC/USDC', 'RENBTC/USDC'], sent: 'renBTC/USDC' }
  ] as const

  for (const { exchange, date, requested, sent } of cases) {
    test(`${exchange} ${sent}`, () => {
      const mapper = normalizeBookChanges(exchange, new Date(date))
      for (const symbol of requested) {
        assert.deepEqual(mapper.getFilters([symbol])[0].symbols, [sent])
      }
    })
  }

  test('Poloniex messages use upper case', () => {
    const data = [{ symbol: 'Sophon_USDT', bids: [], asks: [['0.06', '10']], ts: 1796373136771 }]
    const message = { channel: 'book_lv2', action: 'snapshot', data }
    const [book] = [...normalizeBookChanges('poloniex', new Date('2026-12-04')).map(message, new Date())!]
    assert.strictEqual(book.symbol, 'SOPHON_USDT')
  })
})
