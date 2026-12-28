import { describe, test } from 'node:test'
import { assert, errorMessageIncludes, snapshot } from './assertions.ts'
import {
  EXCHANGES,
  EXCHANGE_CHANNELS_INFO,
  normalizeBookChanges,
  normalizeDerivativeTickers,
  normalizeTrades,
  normalizeOptionsSummary,
  normalizeLiquidations,
  normalizeBookTickers
} from '../dist/index.js'
import type { Exchange, Mapper } from '../dist/index.js'
import { getFilters, toNormalizedSymbols } from '../dist/handy.js'

const exchangesWithDerivativeInfo: Exchange[] = [
  'bingx-futures',
  'backpack',
  'whitebit',
  'delta-india',
  'coinbase-derivatives',
  'bitstamp',
  'aster-futures',
  'bitmex',
  'binance-futures',
  'bitfinex-derivatives',
  'cryptofacilities',
  'deribit',
  'okex-futures',
  'okex-swap',
  'bybit',
  'phemex',
  'ftx',
  'delta',
  'binance-delivery',
  'huobi-dm',
  'huobi-dm-swap',
  'gate-io-futures',
  'mexc-futures',
  'coinflex',
  'huobi-dm-linear-swap',
  'ascendex',
  'dydx',
  'dydx-v4',
  'crypto-com',
  'woo-x',
  'kucoin-futures',
  'bitget-futures',
  'coinbase-international',
  'hyperliquid',
  'lighter',
  'lighter-rh',
  'bullish'
]

const exchangesWithBookTickerInfo: Exchange[] = [
  'bingx',
  'bingx-futures',
  'backpack',
  'whitebit',
  'delta-india',
  'coinbase-derivatives',
  'aster',
  'aster-futures',
  'ascendex',
  'binance',
  'binance-futures',
  'binance-delivery',
  'binance-dex',
  'binance-european-options',
  'bitfinex',
  'bitfinex-derivatives',
  'bitflyer',
  'bitmex',
  'bitvavo',
  'coinbase',
  'cryptofacilities',
  'deribit',
  'ftx',
  'ftx-us',
  'huobi',
  'huobi-dm',
  'huobi-dm-linear-swap',
  'huobi-dm-swap',
  'kraken',
  'okex',
  'okex-futures',
  'okex-swap',
  'okex-options',
  'okcoin',
  'serum',
  'gate-io-futures',
  'bybit-spot',
  'crypto-com',
  'kucoin',
  'woo-x',
  'delta',
  'bybit',
  'gate-io',
  'okex-spreads',
  'kucoin-futures',
  'bitget',
  'bitget-futures',
  'coinbase-international',
  'hyperliquid',
  'lighter',
  'lighter-rh',
  'gemini',
  'bullish',
  'mexc',
  'polymarket'
]

const exchangesWithOptionsSummary: Exchange[] = [
  'delta-india',
  'cryptofacilities',
  'deribit',
  'okex-options',
  'huobi-dm-options',
  'bybit-options',
  'binance-european-options',
  'bullish'
]

const exchangesWithLiquidationsSupport: Exchange[] = [
  'backpack',
  'gate-io-futures',
  'aster-futures',
  'ftx',
  'bitmex',
  'deribit',
  'binance-futures',
  'binance-delivery',
  'bitfinex-derivatives',
  'cryptofacilities',
  'huobi-dm',
  'huobi-dm-swap',
  'huobi-dm-linear-swap',
  'bybit',
  'okex-futures',
  'okex-swap',
  'dydx-v4',
  'bitget-futures',
  'lighter',
  'lighter-rh'
]

const createMapper = (exchange: Exchange, localTimestamp?: Date) => {
  let normalizers: any = [normalizeTrades, normalizeBookChanges]
  if (exchangesWithDerivativeInfo.includes(exchange)) {
    normalizers.push(normalizeDerivativeTickers)
  }

  if (exchangesWithOptionsSummary.includes(exchange)) {
    normalizers.push(normalizeOptionsSummary)
  }

  if (exchangesWithLiquidationsSupport.includes(exchange)) {
    normalizers.push(normalizeLiquidations)
  }

  if (exchangesWithBookTickerInfo.includes(exchange)) {
    normalizers.push(normalizeBookTickers)
  }

  const mappersForExchange = normalizers.map((m: any) =>
    localTimestamp === undefined ? m.getLatest(exchange) : m(exchange, localTimestamp)
  ) as Mapper<any, any>[]

  return {
    map(message: any, localTimestamp: Date) {
      const responses: any[] = []
      for (const mapper of mappersForExchange) {
        if (mapper.canHandle(message)) {
          const mappedMessages = mapper.map(message, localTimestamp)
          if (!mappedMessages) {
            continue
          }

          for (const message of mappedMessages) {
            // `disconnect` messages rely on this spelling.
            assert.deepEqual([message.symbol], toNormalizedSymbols(message.exchange, [message.symbol]))
            responses.push(message)
          }
        }
      }

      return responses
    }
  }
}

describe('mappers', () => {
  for (const exchange of ['bingx', 'bingx-futures'] as const) {
    test(`map ${exchange} captured messages`, () => {
      // Recorder captures from 2026-11-18/23, with depth levels trimmed.
      const fixtures = {
        bingx: [
          {
            code: 0,
            id: '1',
            msg: 'SUCCESS',
            timestamp: 1794990074978
          },
          {
            code: 0,
            timestamp: 1794990074978,
            dataType: 'BTC-USDT@incrDepth',
            data: {
              action: 'all',
              lastUpdateId: 1101304,
              sourceUpdateId: 16609235752,
              bids: {
                '64619.92': '0.004298',
                '64617.87': '8.254757'
              },
              asks: {
                '65584.98': '0.000004',
                '65584.42': '0.000040'
              }
            }
          },
          {
            code: 0,
            data: {
              action: 'update',
              asks: {
                '65584.98': '0.000004',
                '65584.42': '0.000040'
              },
              bids: {},
              lastUpdateId: 1101305,
              sourceUpdateId: 16609235756
            },
            dataType: 'BTC-USDT@incrDepth',
            success: true,
            timestamp: 1794990075090
          },
          {
            code: 0,
            data: {
              E: 1794990075328,
              T: 1794990075307,
              e: 'trade',
              m: true,
              p: '64621.93',
              q: '0.006856',
              s: 'BTC-USDT',
              t: '248444076'
            },
            dataType: 'BTC-USDT@trade',
            success: true,
            timestamp: 1794990075328
          },
          {
            code: 0,
            data: {
              A: '0.004057',
              B: '0.007133',
              E: 1794990075389,
              a: '64621.94',
              b: '64621.92',
              e: 'bookTicker',
              s: 'BTC-USDT'
            },
            dataType: 'BTC-USDT@bookTicker',
            success: true,
            timestamp: 1794990075389
          },
          {
            code: 0,
            timestamp: 1794990076136,
            dataType: 'BTC-USDT@ticker',
            data: {
              e: '24hTicker',
              E: 1794990076134,
              s: 'BTC-USDT',
              p: 96.92,
              P: '0.15%',
              o: 64525.02,
              h: 65441.24,
              l: 63339.9,
              c: 64621.94,
              v: 2490.28,
              q: 160451750.55,
              O: 1794903676134,
              C: 1794990076134,
              A: 64621.94,
              a: 0.004057,
              B: 64621.92,
              b: 0.007133
            }
          }
        ],
        'bingx-futures': [
          {
            id: '1',
            code: 0,
            msg: '',
            dataType: '',
            data: null
          },
          {
            code: 0,
            dataType: 'BTC-USDT@incrDepth',
            data: {
              action: 'all',
              lastUpdateId: 789424784,
              time: 1795426539740,
              bids: [
                ['61573.7', '28.6485'],
                ['61573.5', '0.0134']
              ],
              asks: [
                ['61573.8', '18.7314'],
                ['61574.0', '7.5855']
              ]
            }
          },
          {
            code: 0,
            dataType: 'BTC-USDT@incrDepth',
            data: {
              action: 'update',
              lastUpdateId: 789424785,
              time: 1795426539775,
              bids: [
                ['61573.7', '0.0000'],
                ['61573.5', '0.0000']
              ],
              asks: [
                ['61816.9', '0.0000'],
                ['61815.1', '0.0000']
              ]
            }
          },
          {
            code: 0,
            dataType: 'BTC-USDT@trade',
            data: [
              {
                t: '766441347',
                q: '0.0004',
                p: '61571.2',
                T: 1795426539746,
                m: true,
                s: 'BTC-USDT'
              }
            ]
          },
          {
            code: 0,
            dataType: 'NCSKMSFT2USD-USDT@trade',
            data: [
              {
                t: '139498775',
                q: '0.006',
                p: '500.43',
                T: 1795426540214,
                m: true,
                s: 'NCSKMSFT2USD-USDT'
              },
              {
                t: '139498776',
                q: '0.005',
                p: '500.44',
                T: 1795426540214,
                m: false,
                s: 'NCSKMSFT2USD-USDT'
              }
            ]
          },
          {
            code: 0,
            dataType: 'BTC-USDT@bookTicker',
            data: {
              e: 'bookTicker',
              u: 267380417,
              E: 1795426539790,
              T: 1795426539655,
              s: 'BTC-USDT',
              b: '61571.2',
              B: '24.7217',
              a: '61571.3',
              A: '21.7630'
            }
          },
          {
            code: 0,
            dataType: 'BTC-USDT@ticker',
            data: {
              e: '24hTicker',
              E: 1795426540703,
              s: 'BTC-USDT',
              p: '12.1',
              P: '0.02',
              c: '61572.8',
              L: '0.0008',
              h: '61945.5',
              l: '59885.9',
              v: '23978.1900',
              q: '1464540629.71',
              o: '61560.7',
              O: 1795426363333,
              C: 1795426540341,
              A: '61581.9',
              a: '9.0777',
              B: '61572.7',
              b: '46.2796'
            }
          },
          {
            code: 0,
            dataType: 'BTC-USDT@premiumIndex',
            generated: true,
            data: {
              symbol: 'BTC-USDT',
              markPrice: '61581.6',
              indexPrice: '61607.7',
              lastFundingRate: '0.00004100',
              nextFundingTime: 1795449600000,
              fundingIntervalHours: 8,
              minFundingRate: '-0.003000',
              maxFundingRate: '0.003000',
              updateTime: 1795420800000
            }
          },
          {
            code: 0,
            dataType: 'BTC-USDT@openInterest',
            generated: true,
            data: {
              openInterest: '613901942.7',
              symbol: 'BTC-USDT',
              time: 1795426541142
            }
          },
          {
            code: 0,
            dataType: 'BTC-USDT@markPrice',
            data: {
              e: 'markPriceUpdate',
              E: 1795426540489,
              s: 'BTC-USDT',
              p: '61580.8'
            }
          }
        ]
      }
      const localTimestamp = new Date('2026-11-24T00:00:00Z')
      const mapper = createMapper(exchange, localTimestamp)
      snapshot(fixtures[exchange].flatMap((message: unknown) => mapper.map(message, localTimestamp)))
    })
  }

  test('map backpack captured messages', () => {
    // Recorder payloads captured on 2026-10-29/30 (unneeded fields trimmed), plus the documented liquidation sample.
    const mapper = createMapper('backpack', new Date('2026-10-30T14:16:00Z'))
    const localTimestamp = new Date('2026-10-30T14:16:20Z')
    const messages = [
      {
        stream: 'depthSnapshot.TRX_USDC',
        generated: true,
        data: {
          asks: [['0.4858', '5366']],
          bids: [
            ['0.3325', '427'],
            ['0.33838', '5880']
          ],
          lastUpdateId: '7857556',
          timestamp: 1793369773514033
        }
      },
      {
        stream: 'bookTicker.MU.US_USDC',
        data: { A: '0.59', B: '0.52', E: 1793369772776562, T: 1793369772776272, a: '892.87', b: '892.30', s: 'MU.US_USDC', u: 113706708 }
      },
      {
        stream: 'trade.BTC_USDC_PERP',
        data: { E: 1793369773776242, T: 1793369773767000, m: false, p: '76651.0', q: '0.00040', s: 'BTC_USDC_PERP', t: 100268487 }
      },
      {
        stream: 'openInterest.BTC_USDC_PERP',
        data: { E: 1793284101384223, e: 'openInterest', s: 'BTC_USDC_PERP', o: '304.56952000000000000000000000' }
      },
      { stream: 'ticker.BTC_USDC_PERP', data: { E: 1793369773180613, s: 'BTC_USDC_PERP', c: '76612.3', o: '80341.7' } },
      {
        stream: 'markPrice.BTC_USDC_PERP',
        data: { E: 1793369773418975, s: 'BTC_USDC_PERP', p: '76630.3', f: '0.0000125', i: '76653.05933307', n: 1793372400000 }
      },
      {
        stream: 'liquidation.SOL_USDC_PERP',
        data: { e: 'liquidation', E: 1694688638091000, q: '10', p: '18.70', S: 'Bid', s: 'SOL_USDC_PERP', T: 567 }
      },
      { stream: 'stockPrice.MU', data: { e: 'stockPrice', symbol: 'MU', mid: '892.277', timestamp: 1793369772565 } },
      { stream: 'stockIndicativeQuote.MU', data: { symbol: 'MU', bid: '890.74', ask: '893.59' } }
    ]
    snapshot(messages.flatMap((message) => mapper.map(message, localTimestamp)))
  })

  test('map WhiteBIT captured spot and perpetual messages', () => {
    const mapper = createMapper('whitebit')
    const localTimestamp = new Date('2026-10-26T11:46:00.000Z')
    const messages = [
      { id: 1, error: null, result: { status: 'success' } },
      { id: 2, error: { code: 1, message: 'invalid argument' }, result: null },
      {
        method: 'depth_update',
        params: [true, { timestamp: 1793015158.6166, update_id: 10, asks: [['0.2811', '276.84']], bids: [['0.281', '42']] }, 'ZK_USDT']
      },
      {
        method: 'depth_update',
        params: [false, { timestamp: 1793015158.716601, update_id: 12, past_update_id: 10, asks: [['0.2811', '0']] }, 'ZK_USDT']
      },
      { method: 'depth_update', params: [true, { timestamp: 1793015168.716601, update_id: 20, bids: [], asks: [] }, 'ZK_USDT'] },
      {
        method: 'trades_update',
        params: [
          'ZK_EUR',
          [
            { id: 24437542964, time: 1793015103.541445, price: '0.01088', amount: '23552.2', type: 'buy' },
            { id: 24437542963, time: 1793015103.541445, price: '0.01086', amount: '3379.8', type: 'buy' }
          ]
        ]
      },
      {
        method: 'trades_update',
        params: ['ZK_EUR', [{ id: 24437542965, time: 1793015160.123456, price: '0.01089', amount: '12', type: 'sell', rpi: true }]]
      },
      {
        method: 'bookTicker_update',
        params: [[1793015159.449317, 1793015159.486572, 'SOL_UAH', 5375485383, '4343.5701', '1.0835', '4363.1738', '1.4775']]
      },
      { method: 'bookTicker_update', params: [[1793015159.549317, 1793015159.586572, 'SOL_UAH', 5375485384, '0', '0', '', '0']] },
      {
        method: 'trades_update',
        params: ['DASH_PERP', [{ id: 24437542966, time: 1793015159.541445, price: '52.7', amount: '0.5', type: 'buy' }]]
      },
      {
        method: 'futures_update',
        params: ['DASH_PERP', { open_interest: '7056491', mark_price: '1', funding_rate: '1' }],
        generated: true
      },
      { method: 'premiumIndex_update', params: ['DASH_PERP', '52.69', '52.72', '0.0001', 1793030400000, 1793015159.820231] },
      { method: 'futures_update', params: ['DASH_PERP', { open_interest: '0' }], generated: true },
      { method: 'premiumIndex_update', params: ['DASH_PERP', '52.69', '52.72', '0', 1793030400000, 1793015160.320231] },
      { method: 'premiumIndex_update', params: ['DASH_PERP', '52.69', '52.72', '0', 1793030400000, 1793015160.820231] },
      { method: 'premiumIndex_update', params: ['XAU_PERP', '4100.1', '4100', '-0.0001', 1793030400000, 1793015160.820231] }
    ]
    for (const message of messages) {
      snapshot(mapper.map(message, localTimestamp))
    }
    snapshot(createMapper('whitebit').map(messages[11], localTimestamp))
  })

  test('WhiteBIT book tickers skip rows without a positive transaction time and retain valid rows in a batch', () => {
    const localTimestamp = new Date('2026-11-20T12:02:02.300Z')
    const mapper = normalizeBookTickers('whitebit', localTimestamp)
    const emptyRow = [0, 1795176122.3, 'SNDKX_PERP', 1, '0', '0', '0', '0']
    const nullTimeRow = [null, 1795176122.3, 'SNDKX_PERP', 2, '0', '0', '0', '0']
    const validRow = [1795176122, 1795176122.3, 'BTC_USDT', 3, '90000', '1', '90001', '2']

    for (const row of [emptyRow, nullTimeRow]) {
      assert.deepEqual([...mapper.map({ method: 'bookTicker_update', params: [row] }, localTimestamp)!], [])
    }

    const tickers = [...mapper.map({ method: 'bookTicker_update', params: [emptyRow, validRow, nullTimeRow, validRow] }, localTimestamp)!]
    const expectedTicker = {
      type: 'book_ticker',
      exchange: 'whitebit',
      symbol: 'BTC_USDT',
      bidPrice: 90000,
      bidAmount: 1,
      askPrice: 90001,
      askAmount: 2,
      timestamp: Object.assign(new Date('2026-11-20T12:02:02.000Z'), { μs: 0 }),
      localTimestamp
    }
    assert.deepEqual(tickers, [expectedTicker, expectedTicker])
  })

  test('WhiteBIT derivative tickers leave index price, last price and funding unset before a market starts trading', () => {
    // SNDKX_PERP messages recorded on 2026-11-20, right after the market was listed and after trading started.
    const mapper = normalizeDerivativeTickers('whitebit', new Date('2026-11-20T12:02:02.720Z'))
    const messages = [
      [{ method: 'premiumIndex_update', params: ['SNDKX_PERP', '88.34', '0', '0', 0, 1795176122.697975] }, '2026-11-20T12:02:02.720Z'],
      [{ method: 'futures_update', params: ['SNDKX_PERP', { last_price: '0', open_interest: '0' }] }, '2026-11-20T12:02:10.161Z'],
      [
        { method: 'premiumIndex_update', params: ['SNDKX_PERP', '88.19', '88.19', '-0.0001', 1795190400000, 1795177201.294693] },
        '2026-11-20T12:20:01.321Z'
      ]
    ] as const
    const tickers = messages.flatMap(([message, localTimestamp]) => [...mapper.map(message, new Date(localTimestamp))!])

    assert.deepEqual(
      tickers.map(({ indexPrice, lastPrice, fundingRate, fundingTimestamp }) => ({ indexPrice, lastPrice, fundingRate, fundingTimestamp })),
      [
        { indexPrice: undefined, lastPrice: undefined, fundingRate: undefined, fundingTimestamp: undefined },
        { indexPrice: 88.19, lastPrice: undefined, fundingRate: -0.0001, fundingTimestamp: new Date(1795190400000) }
      ]
    )
  })

  test('every version of every derivative ticker mapper can send a ticker again after a disconnect', () => {
    for (const exchange of exchangesWithDerivativeInfo) {
      for (const date of [new Date(0), ...normalizeDerivativeTickers.getSwitchDates(exchange as never)]) {
        const mapper: Mapper<any, any> = normalizeDerivativeTickers(exchange as never, date)
        assert.ok(mapper.reset ?? mapper.pendingTickerInfoHelper, `${exchange} from ${date.toISOString()}`)
      }
    }
  })

  test('direct and normalized requests preserve unrestricted channel coverage for every exchange and normalizer', () => {
    const timestamp = new Date('2026-11-01T00:00:00Z')
    for (const normalize of [
      normalizeTrades,
      normalizeBookChanges,
      normalizeBookTickers,
      normalizeDerivativeTickers,
      normalizeOptionsSummary,
      normalizeLiquidations
    ]) {
      for (const exchange of EXCHANGES) {
        let mapper: Mapper<any, any>
        try {
          mapper = normalize(exchange as never, timestamp)
        } catch (error) {
          assert.ok(error instanceof Error && error.message.endsWith(`${exchange} not supported`))
          continue
        }
        const filters = mapper.getFilters([])
        assert.ok(filters.length > 0, `${exchange}: ${normalize.name}`)
        for (const filter of filters) {
          assert.ok(Array.isArray(filter.symbols), `${exchange}: ${normalize.name} ${filter.channel} symbols`)
        }
        assert.deepStrictEqual(mapper.getFilters(), filters, `${exchange}: ${normalize.name}`)
        assert.deepStrictEqual(mapper.getFilters(undefined), filters, `${exchange}: ${normalize.name}`)
        assert.deepStrictEqual(getFilters([mapper]), filters, `${exchange}: ${normalize.name}`)
        assert.deepStrictEqual(getFilters([mapper], []), filters, `${exchange}: ${normalize.name}`)
      }
    }
  })

  test('Delta switches trade and book subscriptions independently', () => {
    for (const [time, trade, book] of [
      ['2020-10-13T23:59:59.999Z', 'recent_trade', 'l2_orderbook'],
      ['2020-10-14T00:00:00.000Z', 'all_trades', 'l2_orderbook'],
      ['2023-03-31T23:59:59.999Z', 'all_trades', 'l2_orderbook'],
      ['2023-04-01T00:00:00.000Z', 'all_trades', 'l2_updates']
    ]) {
      const date = new Date(time)
      const symbols = ['BTCUSDT']
      assert.deepStrictEqual(normalizeTrades('delta', date).getFilters(['btcusdt']), [{ channel: trade, symbols }])
      assert.deepStrictEqual(normalizeBookChanges('delta', date).getFilters(['btcusdt']), [{ channel: book, symbols }])
      assert.deepStrictEqual(normalizeDerivativeTickers('delta', date).getFilters(['btcusdt']), [
        { channel: trade, symbols },
        { channel: 'funding_rate', symbols },
        { channel: 'mark_price', symbols: ['MARK:BTCUSDT'] }
      ])
    }
  })

  test('Deribit uses the exchange spelling of decimal strikes across channels', () => {
    const symbols = ['MATIC_USDC-9MAR24-1D02-C', 'XRP_USDC-CBUT-26SEP25-2D9_3D2_3D4', 'XRP_USDC-CCAL-29JAN27_25DEC26-1d2']
    for (const [normalize, channel] of [
      [normalizeTrades, 'trades'],
      [normalizeLiquidations, 'trades'],
      [normalizeBookChanges, 'book'],
      [normalizeBookTickers, 'ticker'],
      [normalizeDerivativeTickers, 'ticker'],
      [normalizeOptionsSummary, 'ticker']
    ] as const) {
      const mapper = normalize.getLatest('deribit')
      assert.deepStrictEqual(mapper.getFilters(symbols), [
        { channel, symbols: ['MATIC_USDC-9MAR24-1d02-C', 'XRP_USDC-CBUT-26SEP25-2d9_3d2_3d4', 'XRP_USDC-CCAL-29JAN27_25DEC26-1d2'] }
      ])
      assert.strictEqual(mapper.canHandle({ jsonrpc: '2.0', id: 1, result: [] }), false)
      assert.strictEqual(mapper.canHandle({ method: 'heartbeat', params: { type: 'test_request' } }), false)
    }
  })

  test('Bitfinex reports a liquidation once, and positions the system takes over together', () => {
    const mapper = normalizeLiquidations('bitfinex-derivatives', new Date('2025-10-01T08:41:27.017Z'))
    const messages = [
      { event: 'subscribed', channel: 'status', chanId: 2461, key: 'liq:global' },
      // recorded order: the taken-over rest can arrive before the trigger
      [2461, [['pos', 185506460, 1759308086951, null, 'tETHF0:USTF0', -43.02311672, 4162.650577073278, null, 1, 1, null, 4239.1]]],
      [2461, [['pos', 185506460, 1759308086966, null, 'tETHF0:USTF0', -19.30001279, 4162.6505770733, null, 0, 0, null, 4239.9]]],
      [2461, [['pos', 185506460, 1759308086950, null, 'tETHF0:USTF0', -43.02311672, 4162.650577073278, null, 0, 1, null, null]]],
      // two of the positions Bitfinex took over at once on 12 May 2022
      [
        2461,
        [
          ['pos', 152619563, 1652368023053, null, 'tETHF0:BTCF0', 634.17898228, 0.074222451935, null, 0, 0, null, 0.068237],
          ['pos', 154182668, 1652368023053, null, 'tBTCF0:USTF0', -188.81267399, 27324.090560568, null, 0, 0, null, 29647.5]
        ]
      ]
    ] as any[]
    const liquidations = messages.flatMap((message) =>
      mapper.canHandle(message) ? [...mapper.map(message, new Date('2025-10-01T08:41:27.017Z'))!] : []
    )
    assert.deepStrictEqual(
      liquidations.map(({ id, side, amount }) => ({ id, side, amount })),
      [
        { id: '185506460', side: 'buy', amount: 43.02311672 },
        { id: '152619563', side: 'sell', amount: 634.17898228 },
        { id: '154182668', side: 'buy', amount: 188.81267399 }
      ]
    )
  })

  test('Binance Options switches book depth and symbol casing together', () => {
    const before = normalizeBookChanges('binance-european-options', new Date('2025-12-17T15:06:59.999Z'))
    const after = normalizeBookChanges('binance-european-options', new Date('2025-12-17T15:07:00.000Z'))
    assert.deepStrictEqual(before.getFilters(['btc-251219-89000-c']), [{ channel: 'depth100', symbols: ['BTC-251219-89000-C'] }])
    assert.deepStrictEqual(after.getFilters(['BTC-251219-89000-C']), [{ channel: 'depth20', symbols: ['btc-251219-89000-c'] }])
    assert.strictEqual(before.canHandle({ stream: 'btc-251219-89000-c@depth20@100ms' }), false)
    assert.strictEqual(after.canHandle({ stream: 'BTC-251219-89000-C@depth100@100ms' }), false)
  })

  test('Kraken Futures routes option and futures tickers separately on the same feed', () => {
    const option = { feed: 'ticker', product_id: 'OF_XBTUSD_270326_50000_P' }
    const future = { feed: 'ticker', product_id: 'PF_XBTUSD' }
    for (const normalize of [normalizeBookTickers, normalizeDerivativeTickers, normalizeOptionsSummary]) {
      const mapper = normalize.getLatest('cryptofacilities')
      assert.strictEqual(mapper.canHandle(option), normalize === normalizeOptionsSummary)
      assert.strictEqual(mapper.canHandle(future), normalize !== normalizeOptionsSummary)
      assert.strictEqual(mapper.canHandle({ feed: 'ticker', event: 'subscribed' }), false)
    }
  })

  test('Delta India derivative tickers request every symbol on each channel', () => {
    const mapper = normalizeDerivativeTickers('delta-india', new Date('2026-11-01T00:00:00Z'))
    assert.deepStrictEqual(mapper.getFilters(['btc_inr', 'btcusd']), [
      { channel: 'ticker', symbols: ['BTC_INR', 'BTCUSD'] },
      { channel: 'mark_price', symbols: ['MARK:BTC_INR', 'MARK:BTCUSD'] },
      { channel: 'funding_rate', symbols: ['BTC_INR', 'BTCUSD'] }
    ])
  })

  test('map delta-india captured messages', () => {
    // Captured from the India public socket on 2026-10-16; book levels and option batches trimmed.
    const messages = [
      {
        channels: [
          {
            name: 'trades',
            symbols: ['BTCUSD', 'BTC_INR', 'C-BTC-80000-191026']
          },
          {
            name: 'ob_updates',
            symbols: ['BTCUSD', 'BTC_INR', 'C-BTC-80000-191026']
          },
          {
            name: 'ob_l1',
            symbols: ['BTCUSD', 'BTC_INR', 'BTC-191026']
          },
          {
            name: 'ticker',
            symbols: ['BTCUSD', 'BTC_INR', 'BTC-191026']
          },
          {
            name: 'mark_price',
            symbols: ['MARK:BTCUSD', 'MARK:C-BTC-80000-191026']
          },
          {
            name: 'funding_rate',
            symbols: ['BTCUSD']
          },
          {
            name: 'spot_price',
            symbols: ['.DEXBTUSD']
          }
        ],
        type: 'subscriptions'
      },
      {
        p: '81273.0',
        r: 'm',
        s: 1.0,
        sy: 'BTCUSD',
        t: 1792174097937549,
        ts: 1792174098002376,
        type: 'trades'
      },
      {
        a: [
          ['81273.5', '2200'],
          ['81274.0', '2692']
        ],
        action: 'snapshot',
        b: [
          ['81273.0', '3975'],
          ['81272.5', '4864']
        ],
        cs: 3109108501,
        seq: 14200199,
        sy: 'BTCUSD',
        ts: 1792174097661813,
        type: 'ob_updates'
      },
      {
        a: [],
        action: 'update',
        b: [
          ['81273.0', '3976'],
          ['81140.0', '87']
        ],
        cs: 3143118289,
        seq: 14200200,
        sy: 'BTCUSD',
        ts: 1792174097914853,
        type: 'ob_updates'
      },
      {
        ap: '522.0',
        as: '4416',
        bp: '509.0',
        bs: '6974',
        lts: 1792174097379946,
        sy: 'P-BTC-81000-191026',
        ts: 1792174097903963,
        type: 'ob_l1'
      },
      {
        d: [
          {
            g: [null, null, null, null, null],
            i: 27,
            m: '81273.57777161',
            m24hc: '-1.1681',
            ohlc: [82303.5, 82900.5, 80780.0, 81273.0],
            oi: ['900452', '4287192.4100'],
            pb: ['77206.51791868', '85333.51980486'],
            q: ['81273.5', '3019', '81273', '3859', null],
            qiv: [null, null, '-0.36593923'],
            s: 'BTCUSD',
            to: [1096022424.5884914, 1096022424.5884914]
          }
        ],
        sp: '81300.5',
        sy: 'BTCUSD',
        ts: 1792174098711724,
        type: 'ticker'
      },
      {
        d: [
          {
            g: [null, null, null, null, null],
            i: 117569,
            m: null,
            m24hc: '0.0000',
            ohlc: [8313570.5, 8383023.5, 8120491.0, 8204892.0],
            oi: ['0', '0.0000'],
            pb: [null, null],
            q: [null, null, null, null, null],
            qiv: [null, null, null],
            s: 'BTC_INR',
            to: [0.1112030000000002, 10807.844792449998]
          }
        ],
        sp: '8170710.3',
        sy: 'BTC_INR',
        ts: 1792174098711724,
        type: 'ticker'
      },
      {
        d: [
          {
            g: ['0.03757211', '0.00004281', '0.22751967', '-28.53879568', '5.77273691'],
            i: 158697,
            m: '28.4243224',
            m24hc: '5831.3180',
            ohlc: [118.0, 118.0, 20.0, 26.0],
            oi: ['19987', '0.0000'],
            pb: ['0.1', '394.16756097'],
            q: ['30', '4416', '27', '8175', null],
            qiv: ['0.27389662', '0.26869746', '0.27121047'],
            s: 'C-BTC-84800-191026',
            to: [2783010.7404, 2783010.7404]
          },
          {
            g: ['-1.00000000', '0.00000000', '-6.37567681', '-0.00000000', '0.00000000'],
            i: 158678,
            m: '3499.50008017',
            m24hc: '61.2695',
            ohlc: [2514.0, 3861.0, 2362.0, 3445.0],
            oi: ['80', '0.0000'],
            pb: ['1873.97007999', '5126.03007999'],
            q: ['3515', '4424', '3466', '6624', null],
            qiv: ['0.24465265', '0.000005', '0.06366652'],
            s: 'P-BTC-84800-191026',
            to: [13590.4407, 13590.4407]
          }
        ],
        sp: '81300.5',
        sy: 'BTC-191026',
        ts: 1792174098711724,
        type: 'ticker'
      },
      {
        fi: 28800,
        fr: 0.009767216431809646,
        nfr: 1792195200000000,
        sy: 'BTCUSD',
        ts: 1792174131039698,
        type: 'funding_rate'
      },
      {
        p: '81273.22788379',
        sy: 'MARK:BTCUSD',
        ts: 1792174098648749,
        type: 'mark_price'
      },
      {
        p: 81300.2,
        sy: '.DEXBTUSD',
        ts: null,
        type: 'spot_price'
      }
    ]
    const mapper = createMapper('delta-india')
    for (const message of messages) snapshot(mapper.map(message, new Date('2026-10-16T18:08:20.123Z')))
  })

  test('map Coinbase derivatives captured messages', () => {
    const messages = [
      {
        channel: 'products',
        generated: true,
        events: [
          {
            product_id: 'BIP-20DEC30-CDE',
            price: '85920',
            future_product_details: {
              open_interest: '155686',
              funding_rate: '0.000006',
              funding_time: '2026-10-06T09:00:00Z',
              index_price: '85887.354276'
            }
          }
        ]
      },
      {
        channel: 'l2_data',
        timestamp: '2026-10-06T09:46:58.37102425Z',
        events: [
          {
            type: 'snapshot',
            product_id: 'BIP-20DEC30-CDE',
            updates: [
              { side: 'bid', event_time: '2026-10-06T09:46:58.334169Z', price_level: '85920', new_quantity: '39' },
              { side: 'bid', event_time: '2026-10-06T09:46:58.334169Z', price_level: '85915', new_quantity: '495' },
              { side: 'bid', event_time: '2026-10-06T09:46:58.334169Z', price_level: '85910', new_quantity: '523' },
              { side: 'offer', event_time: '2026-10-06T09:46:58.334169Z', price_level: '85930', new_quantity: '2' },
              { side: 'offer', event_time: '2026-10-06T09:46:58.334169Z', price_level: '85935', new_quantity: '438' },
              { side: 'offer', event_time: '2026-10-06T09:46:58.334169Z', price_level: '85940', new_quantity: '584' }
            ]
          }
        ]
      },
      {
        channel: 'l2_data',
        timestamp: '2026-10-06T09:46:58.408793Z',
        events: [
          {
            type: 'update',
            product_id: 'BIP-20DEC30-CDE',
            updates: [
              { side: 'bid', event_time: '2026-10-06T09:46:58.408793Z', price_level: '85900', new_quantity: '802' },
              { side: 'bid', event_time: '2026-10-06T09:46:58.408793Z', price_level: '85895', new_quantity: '732' }
            ]
          }
        ]
      },
      {
        channel: 'market_trades',
        events: [
          {
            type: 'snapshot',
            trades: [
              {
                product_id: 'BIP-20DEC30-CDE',
                trade_id: '127484462977',
                price: '85920',
                size: '4',
                time: '2026-10-06T09:46:51.204473Z',
                side: 'BUY'
              }
            ]
          }
        ]
      },
      {
        channel: 'ticker',
        timestamp: '2026-10-06T09:47:00.391461681Z',
        events: [
          {
            type: 'snapshot',
            tickers: [
              {
                product_id: 'BIP-20DEC30-CDE',
                price: '85920',
                best_bid: '85925',
                best_ask: '85935',
                best_bid_quantity: '25',
                best_ask_quantity: '241'
              }
            ]
          }
        ]
      },
      {
        channel: 'ticker',
        timestamp: '2026-10-06T09:47:00.495358336Z',
        events: [
          {
            type: 'update',
            tickers: [
              {
                product_id: 'BIP-20DEC30-CDE',
                price: '85920',
                best_bid: '85920',
                best_ask: '85935',
                best_bid_quantity: '273',
                best_ask_quantity: '435'
              }
            ]
          }
        ]
      },
      {
        channel: 'market_trades',
        events: [
          {
            type: 'update',
            trades: [
              {
                product_id: 'BIP-20DEC30-CDE',
                trade_id: '127484572489',
                price: '85955',
                size: '3',
                time: '2026-10-06T09:47:18.401683Z',
                side: 'SELL'
              }
            ]
          }
        ]
      },
      {
        channel: 'market_trades',
        timestamp: '2026-10-14T14:33:56.433116124Z',
        events: [
          {
            type: 'snapshot',
            trades: [
              {
                product_id: 'LNK-30OCT26-CDE',
                trade_id: '129924816331',
                price: '12.509',
                size: '1',
                time: '2026-10-14T14:28:56.833665Z',
                side: 'SELL'
              },
              {
                product_id: 'LNK-30OCT26-CDE',
                trade_id: '129845757549',
                price: '12.835',
                size: '14',
                time: '2026-10-14T12:35:32.183889Z',
                side: 'BUY'
              }
            ]
          }
        ]
      },
      {
        channel: 'market_trades',
        timestamp: '2026-10-14T14:33:56.433521146Z',
        events: [
          {
            type: 'update',
            trades: [
              {
                product_id: 'LNK-30OCT26-CDE',
                trade_id: '129845757542',
                price: '12.835',
                size: '1',
                time: '2026-10-14T12:35:32.183797Z',
                side: 'BUY'
              }
            ]
          }
        ]
      },
      {
        channel: 'market_trades',
        timestamp: '2026-10-14T14:37:06.271284915Z',
        events: [
          {
            type: 'update',
            trades: [
              {
                product_id: 'LNK-30OCT26-CDE',
                trade_id: '129929851273',
                price: '12.449',
                size: '2',
                time: '2026-10-14T14:37:06.144077Z',
                side: 'BUY'
              }
            ]
          }
        ]
      },
      // Recorded, newest trade first
      {
        channel: 'market_trades',
        timestamp: '2026-12-01T14:00:57.607918682Z',
        sequence_num: 3912897,
        events: [
          {
            type: 'update',
            trades: [
              {
                product_id: 'BIP-20DEC30-CDE',
                trade_id: '145588175785',
                price: '60445',
                size: '1',
                time: '2026-12-01T14:00:57.559152Z',
                side: 'BUY'
              },
              {
                product_id: 'BIP-20DEC30-CDE',
                trade_id: '145588175778',
                price: '60450',
                size: '5',
                time: '2026-12-01T14:00:57.5591Z',
                side: 'BUY'
              }
            ]
          }
        ]
      }
    ]
    const mapper = createMapper('coinbase-derivatives')
    const localTimestamp = new Date('2026-10-06T09:46:39.000Z')
    snapshot(messages.flatMap((message) => mapper.map(message, localTimestamp)))
  })

  test('Coinbase derivatives skips trade backfill and empty quotes, and preserves zero values', () => {
    const mapper = createMapper('coinbase-derivatives')
    const time = new Date('2026-10-06T09:46:39.000Z')
    assert.deepEqual(mapper.map({ channel: 'market_trades', events: [{ type: 'snapshot', trades: [] }] }, time), [])
    assert.deepEqual(
      mapper.map({ channel: 'ticker', timestamp: time.toISOString(), events: [{ tickers: [{ product_id: 'QUIET', price: '' }] }] }, time),
      []
    )
    const product = {
      channel: 'products',
      generated: true,
      events: [
        {
          product_id: 'BIP-20DEC30-CDE',
          future_product_details: {
            open_interest: '5',
            funding_rate: '-0.0001',
            funding_time: '2026-10-06T09:00:00Z',
            index_price: '85900'
          }
        }
      ]
    }
    const first = mapper.map(product, time)[0]
    assert.equal(first.fundingTimestamp, undefined)
    assert.equal(first.markPrice, undefined)
    product.events[0].future_product_details.open_interest = '0'
    product.events[0].future_product_details.funding_rate = '0'
    const second = mapper.map(product, time)[0]
    assert.equal(second.openInterest, 0)
    assert.equal(second.fundingRate, 0)
    const book = mapper.map(
      {
        channel: 'l2_data',
        timestamp: time.toISOString(),
        events: [
          {
            type: 'update',
            product_id: 'BIP-20DEC30-CDE',
            updates: [{ side: 'bid', price_level: '85900', new_quantity: '0', event_time: '2026-10-06T09:46:38.123456Z' }]
          }
        ]
      },
      time
    )[0]
    assert.equal(book.isSnapshot, false)
    assert.equal(book.bids[0].amount, 0)
    assert.equal(book.timestamp.μs, 456)
  })

  test('Coinbase derivatives emits price changes without waiting for products and retains merged fields', () => {
    const mapper = createMapper('coinbase-derivatives')
    const localTimestamp = new Date('2026-10-06T09:46:40.000Z')
    const ticker = {
      channel: 'ticker',
      timestamp: '2026-10-06T09:46:38.123456Z',
      events: [{ tickers: [{ product_id: 'BIP-20DEC30-CDE', price: '100' }] }]
    }
    const first = mapper.map(ticker, localTimestamp)
    assert.equal(first.length, 1)
    assert.equal(first[0].type, 'derivative_ticker')
    assert.equal(first[0].lastPrice, 100)
    assert.equal(first[0].timestamp.valueOf(), Date.parse(ticker.timestamp))
    assert.equal(first[0].timestamp.μs, 456)
    assert.equal(first[0].localTimestamp, localTimestamp)

    ticker.timestamp = '2026-10-06T09:46:39.000000Z'
    assert.deepEqual(mapper.map(ticker, localTimestamp), [])
    ticker.events[0].tickers[0].price = '101'
    assert.equal(mapper.map(ticker, localTimestamp)[0].lastPrice, 101)
    ticker.events[0].tickers[0].price = '102'
    assert.equal(mapper.map(ticker, localTimestamp)[0].lastPrice, 102)
    assert.equal(first[0].lastPrice, 100)

    const products = {
      channel: 'products',
      generated: true,
      events: [
        {
          product_id: 'BIP-20DEC30-CDE',
          price: '99',
          future_product_details: { open_interest: '5', funding_rate: '0', index_price: '103' }
        }
      ]
    }
    const merged = mapper.map(products, localTimestamp)
    assert.equal(merged.length, 1)
    assert.equal(merged[0].lastPrice, 102)
    assert.equal(merged[0].openInterest, 5)
    assert.equal(merged[0].fundingRate, 0)
    assert.equal(merged[0].indexPrice, 103)
    assert.deepEqual(mapper.map(products, localTimestamp), [])

    ticker.timestamp = '2026-10-06T09:46:41.123789Z'
    ticker.events[0].tickers[0].price = '104'
    const updated = mapper.map(ticker, new Date('2026-10-06T09:46:42.000Z'))[0]
    assert.equal(updated.lastPrice, 104)
    assert.equal(updated.openInterest, 5)
    assert.equal(updated.fundingRate, 0)
    assert.equal(updated.indexPrice, 103)
    assert.equal(updated.timestamp.valueOf(), Date.parse(ticker.timestamp))
    assert.equal(updated.timestamp.μs, 789)
  })

  test('map deribit messages', () => {
    const messages = [
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'trades.BTC-PERPETUAL.raw',
          data: [
            {
              trade_seq: 20944815,
              trade_id: '39355898',
              timestamp: 1567296022565,
              tick_direction: 2,
              price: 9598.5,
              instrument_name: 'BTC-PERPETUAL',
              index_price: 9600.8,
              direction: 'sell',
              amount: 2000.0
            },
            {
              trade_seq: 20944816,
              trade_id: '39355899',
              timestamp: 1567296022565,
              tick_direction: 3,
              price: 9598.5,
              instrument_name: 'BTC-PERPETUAL',
              index_price: 9600.8,
              direction: 'sell',
              amount: 50.0
            }
          ]
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'quote.BTC-PERPETUAL',
          data: {
            timestamp: 1567296000183,
            instrument_name: 'BTC-PERPETUAL',
            best_bid_price: 9600.5,
            best_bid_amount: 162800.0,
            best_ask_price: 9601.0,
            best_ask_amount: 49710.0
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'book.ETH-PERPETUAL.raw',
          data: {
            timestamp: 1564617600273,
            instrument_name: 'ETH-PERPETUAL',
            change_id: 1776289261,
            bids: [
              ['new', 217.8, 1895.0],
              ['new', 217.75, 712.0]
            ],
            asks: [
              ['new', 218.6, 179803.0],
              ['new', 218.65, 7887.0]
            ]
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'book.ETH-PERPETUAL.raw',
          data: {
            timestamp: 1564617654272,
            prev_change_id: 1776294621,
            instrument_name: 'ETH-PERPETUAL',
            change_id: 1776294623,
            bids: [['delete', 217.8, 0.0]],
            asks: [
              ['change', 219.2, 64903.0],
              ['change', 219.1, 19343.0]
            ]
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'ticker.BTC-PERPETUAL.raw',
          data: {
            timestamp: 1564617604229,
            stats: { volume: 24618.46215298, low: 9569.5, high: 10131.5 },
            state: 'open',
            settlement_price: 9743.97,
            open_interest: 66128281,
            min_price: 9942.76,
            max_price: 10245.58,
            mark_price: 10094.1,
            last_price: 10095.5,
            instrument_name: 'BTC-PERPETUAL',
            index_price: 10091.15,
            funding_8h: 0.00016281,
            current_funding: 0.0,
            best_bid_price: 10095.0,
            best_bid_amount: 7000.0,
            best_ask_price: 10095.5,
            best_ask_amount: 250.0
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'ticker.BTC-PERPETUAL.raw',
          data: {
            timestamp: 1569888003897,
            stats: { volume: 43610.27177267, low: 7684.0, high: 8353.0 },
            state: 'open',
            settlement_price: 7792.17,
            open_interest: 84844461,
            min_price: 8179.57,
            max_price: 8428.7,
            mark_price: 8304.39,
            last_price: 8304.5,
            instrument_name: 'BTC-PERPETUAL',
            index_price: 8305.94,
            funding_8h: -0.00008477,
            current_funding: 0.0,
            best_bid_price: 8304.0,
            best_bid_amount: 267900.0,
            best_ask_price: 8304.5,
            best_ask_amount: 5260.0
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'ticker.BTC-8JUN20-8750-P.raw',
          data: {
            underlying_price: 9724.48,
            underlying_index: 'SYN.BTC-8JUN20',
            timestamp: 1591603200048,
            stats: { volume: 2.5, price_change: 0.0, low: 0.0005, high: 0.0005 },
            state: 'closed',
            open_interest: 0.0,
            min_price: 0.0001,
            max_price: 0.015,
            mark_price: 0.0,
            mark_iv: 70.0,
            last_price: 0.0005,
            interest_rate: 0.0,
            instrument_name: 'BTC-8JUN20-8750-P',
            index_price: 9729.25,
            greeks: { vega: 0.0, theta: 0.0, rho: 0.0, gamma: 0.0, delta: 0.0 },
            estimated_delivery_price: 'expired',
            delivery_price: 9728.65,
            bid_iv: 0.0,
            best_bid_price: 0.0,
            best_bid_amount: 0.0,
            best_ask_price: 0.0,
            best_ask_amount: 0.0,
            ask_iv: 500.0
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'ticker.BTC-5JUN20-9250-C.raw',
          data: {
            underlying_price: 9440.73,
            underlying_index: 'SYN.BTC-5JUN20',
            timestamp: 1590969652595,
            stats: { volume: 13.4, price_change: -19.1489, low: 0.037, high: 0.047 },
            state: 'open',
            settlement_price: 0.05,
            open_interest: 533.2,
            min_price: 0.0115,
            max_price: 0.069,
            mark_price: 0.03847784,
            mark_iv: 63.21,
            last_price: 0.038,
            interest_rate: 0.0,
            instrument_name: 'BTC-5JUN20-9250-C',
            index_price: 9434.36,
            greeks: { vega: 3.88497, theta: -28.34113, rho: 0.66242, gamma: 0.00058, delta: 0.62959 },
            estimated_delivery_price: 9434.36,
            bid_iv: 58.39,
            best_bid_price: 0.0365,
            best_bid_amount: 15.4,
            best_ask_price: 0.04,
            best_ask_amount: 4.8,
            ask_iv: 66.9
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'ticker.ETH-5JUN20-310-P.raw',
          data: {
            underlying_price: 231.7,
            underlying_index: 'SYN.ETH-5JUN20',
            timestamp: 1590969597073,
            stats: { volume: null, price_change: null, low: null, high: null },
            state: 'open',
            settlement_price: 0.29,
            open_interest: 0.0,
            min_price: 0.299,
            max_price: 0.383,
            mark_price: 0.33859,
            mark_iv: 118.63,
            last_price: null,
            interest_rate: 0.0,
            instrument_name: 'ETH-5JUN20-310-P',
            index_price: 231.54,
            greeks: { vega: 0.0092, theta: -0.12594, rho: -0.03643, gamma: 0.00122, delta: -0.98566 },
            estimated_delivery_price: 231.54,
            bid_iv: 0.0,
            best_bid_price: 0.0,
            best_bid_amount: 0.0,
            best_ask_price: 0.0,
            best_ask_amount: 0.0,
            ask_iv: 0.0
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'ticker.ETH-10JUN20-270-C.raw',
          data: {
            underlying_price: 244.14,
            underlying_index: 'SYN.ETH-10JUN20',
            timestamp: 1591608298178,
            stats: { volume: null, price_change: null, low: null, high: null },
            state: 'open',
            open_interest: 0.0,
            min_price: 0.0001,
            max_price: 0.0155,
            mark_price: 0.000632,
            mark_iv: 72.96,
            last_price: null,
            interest_rate: 0.0,
            instrument_name: 'ETH-10JUN20-270-C',
            index_price: 243.98,
            greeks: { vega: 0.01246, theta: -0.15436, rho: 0.00039, gamma: 0.00539, delta: 0.03105 },
            estimated_delivery_price: 243.98,
            bid_iv: 0.0,
            best_bid_price: 0.0,
            best_bid_amount: 0.0,
            best_ask_price: 0.0,
            best_ask_amount: 0.0,
            ask_iv: 0.0
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'trades.BTC-PERPETUAL.raw',
          data: [
            {
              trade_seq: 40781986,
              trade_id: '66460463',
              timestamp: 1584058044032,
              tick_direction: 3,
              price: 4469.5,
              liquidation: 'T',
              instrument_name: 'BTC-PERPETUAL',
              index_price: 4805.41,
              direction: 'sell',
              amount: 1120
            }
          ]
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'trades.BTC-PERPETUAL.raw',
          data: [
            {
              trade_seq: 40782080,
              trade_id: '66460626',
              timestamp: 1584058067675,
              tick_direction: 3,
              price: 4458.5,
              liquidation: 'M',
              instrument_name: 'BTC-PERPETUAL',
              index_price: 4793.6,
              direction: 'buy',
              amount: 2500
            }
          ]
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'book.ETH-10SEP21-3350-P.raw',
          data: {
            type: 'change',
            timestamp: 1631026812566,
            prev_change_id: 0,
            instrument_name: 'ETH-10SEP21-3350-P',
            change_id: 14617771529,
            bids: [['new', 0.019, 93.0]],
            asks: [['new', 0.037, 93.0]]
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'book.LINK_USDC-PERPETUAL.raw',
          data: {
            type: 'snapshot',
            timestamp: 1654041599955,
            instrument_name: 'LINK_USDC-PERPETUAL',
            prev_change_id: 20,
            change_id: 1232767964,
            bids: [
              ['new', 7.562, 34.0],
              ['new', 7.561, 329.0],
              ['new', 7.56, 401.0],
              ['new', 7.559, 133.0],
              ['new', 7.558, 660.0]
            ],
            asks: []
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'ticker.BTC-STRD-30SEP22-20000.raw',
          data: {
            underlying_price: 21478.45,
            underlying_index: 'index_price',
            timestamp: 1661274180291,
            stats: { volume: null, price_change: null, low: null, high: null },
            state: 'open',
            open_interest: 0.0,
            min_price: 0.1364,
            max_price: 0.271,
            mark_price: 0.1922,
            mark_iv: 149.18,
            last_price: null,
            interest_rate: 0.0,
            instrument_name: 'BTC-STRD-30SEP22-20000',
            index_price: 21478.45,
            implied_bid: 0.189,
            implied_ask: 0.196,
            greeks: { vega: 50.40834, theta: -49.97019, rho: 2.9473, gamma: 0.00014, delta: 0.32525 },
            estimated_delivery_price: 21478.45,
            combo_state: 'active',
            bid_iv: 0.0,
            best_bid_price: 0.0,
            best_bid_amount: 0.0,
            best_ask_price: 0.0,
            best_ask_amount: 0.0,
            ask_iv: 0.0
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'ticker.BTC-FS-30SEP22_PERP.raw',
          data: {
            timestamp: 1662681659203,
            stats: { volume_usd: null, volume: null, price_change: null, low: null, high: null },
            state: 'open',
            settlement_price: -5.64,
            open_interest: 0,
            min_price: -67.0,
            max_price: 87.5,
            mark_price: 10.12,
            last_price: -13.5,
            instrument_name: 'BTC-FS-30SEP22_PERP',
            index_price: 19320.68,
            implied_bid: 8.5,
            implied_ask: 10.5,
            estimated_delivery_price: 19320.68,
            combo_state: 'active',
            best_bid_price: -7.0,
            best_bid_amount: 300000.0,
            best_ask_price: -5.0,
            best_ask_amount: 300000.0
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'ticker.BTC-CSR12-16SEP22-21000_23000.raw',
          data: {
            underlying_price: 19322.48,
            underlying_index: 'index_price',
            timestamp: 1662681656186,
            stats: { volume: null, price_change: null, low: null, high: null },
            state: 'open',
            settlement_price: 0.00488191,
            open_interest: 0.0,
            min_price: -0.0096,
            max_price: 0.0203,
            mark_price: 0.0053,
            mark_iv: -74.2,
            last_price: null,
            interest_rate: 0.0,
            instrument_name: 'BTC-CSR12-16SEP22-21000_23000',
            index_price: 19322.48,
            implied_bid: 0.004,
            implied_ask: 0.0065,
            greeks: { vega: 2.60113, theta: -9.04163, rho: 0.37783, gamma: 0.00007, delta: 0.10275 },
            estimated_delivery_price: 19322.48,
            combo_state: 'active',
            bid_iv: 0.0,
            best_bid_price: 0.003,
            best_bid_amount: 18.0,
            best_ask_price: 0.008,
            best_ask_amount: 18.0,
            ask_iv: 0.0
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'ticker.MATIC_USDC-9MAR24-1d02-C.raw',
          data: {
            estimated_delivery_price: 1.1367,
            best_bid_amount: 0.0,
            best_ask_amount: 0.0,
            bid_iv: 0.0,
            ask_iv: 0.0,
            underlying_index: 'index_price',
            underlying_price: 1.1367,
            mark_iv: 209.64,
            best_bid_price: 0.0,
            best_ask_price: 0.0,
            interest_rate: 0,
            open_interest: 0.0,
            max_price: 60.139,
            min_price: 0.0005,
            last_price: null,
            instrument_name: 'MATIC_USDC-9MAR24-1d02-C',
            mark_price: 0.139,
            index_price: 1.1367,
            greeks: { rho: 0.00004, theta: -0.01323, vega: 0.00024, gamma: 1.70098, delta: 0.7869 },
            stats: { volume_notional: 0.0, volume_usd: 0.0, volume: 0.0, price_change: null, low: null, high: null },
            state: 'open',
            timestamp: 1709809020064
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'ticker.HYPE_USDC.raw',
          data: {
            timestamp: 1797336000016,
            state: 'open',
            stats: { high: 63.4, low: 59.12, volume: 748222.942, price_change: -1.7105, volume_delayed: 0.0, volume_realtime: 748222.942 },
            index_price: 60.914,
            instrument_name: 'HYPE_USDC',
            last_price: 60.0,
            min_price: 59.39,
            max_price: 62.44,
            mark_price: 60.914,
            best_ask_price: 60.92,
            best_bid_price: 60.91,
            best_ask_amount: 35.562,
            best_bid_amount: 31.365
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'ticker.XRP_USDC-CCAL-29JAN27_25DEC26-1d2.raw',
          data: {
            timestamp: 1797336000067,
            state: 'open',
            stats: {
              high: null,
              low: null,
              volume: 0.0,
              price_change: null,
              volume_delayed: 0.0,
              volume_realtime: 0.0,
              volume_delayed_usd: 0.0,
              volume_realtime_usd: 0.0,
              volume_usd: 0.0,
              volume_delayed_notional: 0.0,
              volume_notional: 0.0,
              volume_realtime_notional: 0.0
            },
            greeks: { delta: 0.0646, gamma: 0.48252, vega: 0.00033, theta: -0.0002, rho: 6e-5 },
            index_price: 0.74867,
            instrument_name: 'XRP_USDC-CCAL-29JAN27_25DEC26-1d2',
            last_price: 0.0165,
            settlement_price: 0.00574201,
            min_price: -0.009,
            max_price: 0.024,
            mark_price: 0.00595,
            interest_rate: 0.0,
            best_ask_price: 0.0065,
            best_bid_price: 0.0055,
            underlying_index: 'index_price',
            implied_bid: 0.005,
            implied_ask: 0.0065,
            combo_state: 'active',
            underlying_price: 0.74867,
            mark_iv: -29.29,
            bid_iv: 0.0,
            ask_iv: 0.0,
            best_ask_amount: 25000.0,
            best_bid_amount: 25000.0
          }
        }
      },
      // Combo tickers without combo_state and with an inactive one, recorded on 2026-12-01.
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'ticker.BTC_USDC-PS-4DEC26-59000_58000.raw',
          data: {
            timestamp: 1796083500018,
            state: 'open',
            greeks: { delta: -0.12183, gamma: 2.0e-5, vega: 2.00421, theta: -8.4325, rho: -0.69141 },
            index_price: 59344.05,
            instrument_name: 'BTC_USDC-PS-4DEC26-59000_58000',
            last_price: null,
            min_price: 35.0,
            max_price: 770.0,
            mark_price: 350.09,
            interest_rate: 0.0,
            best_ask_price: 370.0,
            best_bid_price: 330.0,
            implied_ask: 365.0,
            implied_bid: 325.0,
            mark_iv: -2.47,
            bid_iv: 0.0,
            ask_iv: 0.0,
            underlying_price: 59344.05,
            underlying_index: 'index_price',
            best_ask_amount: 35.0,
            best_bid_amount: 10.0
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'subscription',
        params: {
          channel: 'ticker.BTC_USDC-PS-25DEC26-60000_54000.raw',
          data: {
            timestamp: 1796083500018,
            state: 'open',
            greeks: { delta: -0.27743, gamma: 2.0e-5, vega: 14.86406, theta: -7.57545, rho: -12.34086 },
            index_price: 59344.05,
            instrument_name: 'BTC_USDC-PS-25DEC26-60000_54000',
            last_price: 2045.0,
            settlement_price: 2017.61253176,
            min_price: 1210.0,
            max_price: 2675.0,
            mark_price: 2019.7,
            interest_rate: 0.0,
            best_ask_price: 2050.0,
            best_bid_price: 1995.0,
            combo_state: 'inactive',
            implied_ask: 2060.0,
            implied_bid: 1980.0,
            mark_iv: -7.37,
            bid_iv: 0.0,
            ask_iv: 0.0,
            underlying_price: 59344.05,
            underlying_index: 'index_price',
            best_ask_amount: 10.0,
            best_bid_amount: 25.0
          }
        }
      }
    ]
    const deribitMapper = createMapper('deribit')
    for (const message of messages) {
      const mappedMessages = deribitMapper.map(message, new Date('2019-06-01T00:00:28.6199940Z'))
      snapshot(mappedMessages)
    }
  })

  test('map dydx skips updates older than the newest one for their price level', () => {
    // Recorded on 2023-01-15. Offsets arrive as 452, 355, 420.
    const messages = [
      { offset: '11031843452', bids: [['20958', '0']], asks: [] },
      { offset: '11031843355', bids: [['20958', '1.0433']], asks: [] },
      { offset: '11031843420', bids: [['20958', '0.05']], asks: [] }
    ].map((contents) => ({ type: 'channel_data', id: 'BTC-USD', channel: 'v3_orderbook', contents }))

    const localTimestamp = new Date('2023-01-15T00:00:09.220Z')
    const mapper = normalizeBookChanges('dydx', localTimestamp)
    const normalized = messages.flatMap((message) => Array.from(mapper.map(message as any, localTimestamp) ?? []))
    assert.deepStrictEqual(
      normalized.map(({ bids }) => bids),
      [[{ price: 20958, amount: 0 }]]
    )
  })

  test('map deribit skips book updates already covered by the snapshot', () => {
    const localTimestamp = new Date('2026-09-22T00:00:04.107Z')
    const mapper = normalizeBookChanges('deribit', localTimestamp)
    // Recorded XRP_USDC-22SEP26-1d52-C startup overlap on 2026-09-22.
    const messages = [
      {
        timestamp: 1790035202619,
        type: 'snapshot',
        change_id: 193075751593,
        bids: [['new', 0.0205, 25000]],
        asks: [['new', 0.028, 25000]]
      },
      {
        timestamp: 1790035202489,
        type: 'change',
        change_id: 193075750635,
        prev_change_id: 193075747266,
        bids: [['change', 0.021, 25000]],
        asks: []
      },
      {
        timestamp: 1790035202619,
        type: 'change',
        change_id: 193075751593,
        prev_change_id: 193075750635,
        bids: [
          ['delete', 0.021, 0],
          ['new', 0.0205, 25000]
        ],
        asks: []
      },
      {
        timestamp: 1790035203098,
        type: 'change',
        change_id: 193075755879,
        prev_change_id: 193075751593,
        bids: [],
        asks: [
          ['new', 0.0275, 25000],
          ['delete', 0.028, 0]
        ]
      }
    ].map((data) => ({
      params: { channel: 'book.XRP_USDC-22SEP26-1d52-C.raw', data: { instrument_name: 'XRP_USDC-22SEP26-1d52-C', ...data } }
    }))

    const normalized = messages.flatMap((message) => Array.from(mapper.map(message, localTimestamp) ?? []))
    assert.deepStrictEqual(
      normalized.map(({ isSnapshot, bids, asks }) => ({ isSnapshot, bids, asks })),
      [
        { isSnapshot: true, bids: [{ price: 0.0205, amount: 25000 }], asks: [{ price: 0.028, amount: 25000 }] },
        {
          isSnapshot: false,
          bids: [],
          asks: [
            { price: 0.0275, amount: 25000 },
            { price: 0.028, amount: 0 }
          ]
        }
      ]
    )
  })

  test('map deribit keeps snapshot alignment separate by instrument and mapper and resets it on snapshots', () => {
    const localTimestamp = new Date('2026-09-22T00:00:00Z')
    const mapper = normalizeBookChanges('deribit', localTimestamp)
    const mapBook = (target: typeof mapper, symbol: string, changeId: number, previousId?: number, type?: 'snapshot' | 'change') =>
      Array.from(
        target.map(
          {
            params: {
              channel: `book.${symbol}.raw`,
              data: {
                instrument_name: symbol,
                timestamp: localTimestamp.valueOf(),
                change_id: changeId,
                prev_change_id: previousId,
                type,
                bids: [],
                asks: []
              }
            }
          },
          localTimestamp
        ) ?? []
      )

    assert.strictEqual(mapBook(mapper, 'BTC-PERPETUAL', 100)[0].isSnapshot, true)
    assert.strictEqual(mapBook(mapper, 'ETH-PERPETUAL', 10, 0)[0].isSnapshot, true)
    assert.strictEqual(mapBook(mapper, 'ETH-PERPETUAL', 11, 10).length, 1)
    assert.deepStrictEqual(mapBook(mapper, 'BTC-PERPETUAL', 99, 98), [])
    assert.strictEqual(mapBook(normalizeBookChanges('deribit', localTimestamp), 'BTC-PERPETUAL', 99, 98).length, 1)
    assert.strictEqual(mapBook(mapper, 'BTC-PERPETUAL', 200, 199, 'snapshot')[0].isSnapshot, true)
    assert.deepStrictEqual(mapBook(mapper, 'BTC-PERPETUAL', 150, 149), [])
    assert.strictEqual(mapBook(mapper, 'BTC-PERPETUAL', 201, 200).length, 1)
  })

  test('map bitmex messages', () => {
    const messages = [
      {
        table: 'trade',
        action: 'insert',
        data: [
          {
            timestamp: '2019-06-01T00:00:19.163Z',
            symbol: 'XBTUSD',
            side: 'Sell',
            size: 1000,
            price: 8544.5,
            tickDirection: 'ZeroMinusTick',
            trdMatchID: 'f73b6f28-075a-3548-a81c-8c843afd2746',
            grossValue: 11703000,
            homeNotional: 0.11703,
            foreignNotional: 1000
          }
        ]
      },
      {
        table: 'instrument',
        action: 'update',
        data: [{ symbol: 'XBTUSD', lastTickDirection: 'ZeroMinusTick', timestamp: '2019-06-01T00:00:19.163Z' }]
      },
      { table: 'orderBookL2', action: 'update', data: [{ symbol: 'XBTUSD', id: 8799145550, side: 'Buy', size: 220288 }] },
      {
        table: 'instrument',
        action: 'partial',
        filter: {},
        data: [
          {
            symbol: 'ETHM19',
            rootSymbol: 'ETH',
            state: 'Open',
            typ: 'FFCCSX',
            listing: '2019-03-15T08:00:00.000Z',
            front: '2019-05-31T12:00:00.000Z',
            expiry: '2019-06-28T12:00:00.000Z',
            settle: '2019-06-28T12:00:00.000Z',
            relistInterval: null,
            inverseLeg: '',
            sellLeg: '',
            buyLeg: '',
            optionStrikePcnt: null,
            optionStrikeRound: null,
            optionStrikePrice: null,
            optionMultiplier: null,
            positionCurrency: 'ETH',
            underlying: 'ETH',
            quoteCurrency: 'XBT',
            underlyingSymbol: 'ETHXBT=',
            reference: 'BMEX',
            referenceSymbol: '.BETHXBT30M',
            calcInterval: null,
            publishInterval: null,
            publishTime: null,
            maxOrderQty: 100000000,
            maxPrice: 10,
            lotSize: 1,
            tickSize: 0.00001,
            multiplier: 100000000,
            settlCurrency: 'XBt',
            underlyingToPositionMultiplier: 1,
            underlyingToSettleMultiplier: null,
            quoteToSettleMultiplier: 100000000,
            isQuanto: false,
            isInverse: false,
            initMargin: 0.02,
            maintMargin: 0.01,
            riskLimit: 5000000000,
            riskStep: 5000000000,
            limit: null,
            capped: false,
            taxed: true,
            deleverage: true,
            makerFee: -0.0005,
            takerFee: 0.0025,
            settlementFee: 0,
            insuranceFee: 0,
            fundingBaseSymbol: '',
            fundingQuoteSymbol: '',
            fundingPremiumSymbol: '',
            fundingTimestamp: null,
            fundingInterval: null,
            fundingRate: null,
            indicativeFundingRate: null,
            rebalanceTimestamp: null,
            rebalanceInterval: null,
            openingTimestamp: '2019-05-31T23:00:00.000Z',
            closingTimestamp: '2019-06-01T00:00:00.000Z',
            sessionInterval: '2000-01-01T01:00:00.000Z',
            prevClosePrice: 0.0311,
            limitDownPrice: null,
            limitUpPrice: null,
            bankruptLimitDownPrice: null,
            bankruptLimitUpPrice: null,
            prevTotalVolume: 4070606,
            totalVolume: 4075076,
            volume: 4470,
            volume24h: 70698,
            prevTotalTurnover: 12718107396000,
            totalTurnover: 12732141124000,
            turnover: 14033728000,
            turnover24h: 219620772000,
            homeNotional24h: 70698,
            foreignNotional24h: 2196.2077199999994,
            prevPrice24h: 0.03089,
            vwap: 0.03106464,
            highPrice: 0.03163,
            lowPrice: 0.03033,
            lastPrice: 0.03161,
            lastPriceProtected: 0.03161,
            lastTickDirection: 'ZeroPlusTick',
            lastChangePcnt: 0.0233,
            bidPrice: 0.03162,
            midPrice: 0.031625,
            askPrice: 0.03163,
            impactBidPrice: 0.03162,
            impactMidPrice: 0.031625,
            impactAskPrice: 0.03163,
            hasLiquidity: true,
            openInterest: 150499,
            openValue: 475877838000,
            fairMethod: 'ImpactMidPrice',
            fairBasisRate: 0.13,
            fairBasis: 0.00031,
            fairPrice: 0.03162,
            markMethod: 'FairPrice',
            markPrice: 0.03162,
            indicativeTaxRate: 0,
            indicativeSettlePrice: 0.03131,
            optionUnderlyingPrice: null,
            settledPrice: null,
            timestamp: '2019-05-31T23:59:30.000Z'
          },
          {
            symbol: 'LTCM19',
            rootSymbol: 'LTC',
            state: 'Open',
            typ: 'FFCCSX',
            listing: '2019-03-15T08:00:00.000Z',
            front: '2019-05-31T12:00:00.000Z',
            expiry: '2019-06-28T12:00:00.000Z',
            settle: '2019-06-28T12:00:00.000Z',
            relistInterval: null,
            inverseLeg: '',
            sellLeg: '',
            buyLeg: '',
            optionStrikePcnt: null,
            optionStrikeRound: null,
            optionStrikePrice: null,
            optionMultiplier: null,
            positionCurrency: 'LTC',
            underlying: 'LTC',
            quoteCurrency: 'XBT',
            underlyingSymbol: 'LTCXBT=',
            reference: 'BMEX',
            referenceSymbol: '.BLTCXBT30M',
            calcInterval: null,
            publishInterval: null,
            publishTime: null,
            maxOrderQty: 100000000,
            maxPrice: 10,
            lotSize: 1,
            tickSize: 0.000005,
            multiplier: 100000000,
            settlCurrency: 'XBt',
            underlyingToPositionMultiplier: 1,
            underlyingToSettleMultiplier: null,
            quoteToSettleMultiplier: 100000000,
            isQuanto: false,
            isInverse: false,
            initMargin: 0.03,
            maintMargin: 0.015,
            riskLimit: 5000000000,
            riskStep: 5000000000,
            limit: null,
            capped: false,
            taxed: true,
            deleverage: true,
            makerFee: -0.0005,
            takerFee: 0.0025,
            settlementFee: 0,
            insuranceFee: 0,
            fundingBaseSymbol: '',
            fundingQuoteSymbol: '',
            fundingPremiumSymbol: '',
            fundingTimestamp: null,
            fundingInterval: null,
            fundingRate: null,
            indicativeFundingRate: null,
            rebalanceTimestamp: null,
            rebalanceInterval: null,
            openingTimestamp: '2019-05-31T23:00:00.000Z',
            closingTimestamp: '2019-06-01T00:00:00.000Z',
            sessionInterval: '2000-01-01T01:00:00.000Z',
            prevClosePrice: 0.01313,
            limitDownPrice: null,
            limitUpPrice: null,
            bankruptLimitDownPrice: null,
            bankruptLimitUpPrice: null,
            prevTotalVolume: 14683085,
            totalVolume: 14706051,
            volume: 22966,
            volume24h: 193546,
            prevTotalTurnover: 20805359301000,
            totalTurnover: 20836292769500,
            turnover: 30933468500,
            turnover24h: 255133524000,
            homeNotional24h: 193546,
            foreignNotional24h: 2551.3352399999985,
            prevPrice24h: 0.01312,
            vwap: 0.01318207,
            highPrice: 0.01357,
            lowPrice: 0.0129,
            lastPrice: 0.01354,
            lastPriceProtected: 0.01354,
            lastTickDirection: 'ZeroMinusTick',
            lastChangePcnt: 0.032,
            bidPrice: 0.013535,
            midPrice: 0.0135375,
            askPrice: 0.01354,
            impactBidPrice: 0.01353146,
            impactMidPrice: 0.013535,
            impactAskPrice: 0.01354,
            hasLiquidity: true,
            openInterest: 204654,
            openValue: 276958258200,
            fairMethod: 'ImpactMidPrice',
            fairBasisRate: 0.15,
            fairBasis: 0.000151,
            fairPrice: 0.013533,
            markMethod: 'FairPrice',
            markPrice: 0.013533,
            indicativeTaxRate: 0,
            indicativeSettlePrice: 0.013382,
            optionUnderlyingPrice: null,
            settledPrice: null,
            timestamp: '2019-05-31T23:59:55.000Z'
          }
        ]
      },
      {
        table: 'instrument',
        action: 'update',
        data: [
          {
            symbol: 'ETHM19',
            lastPrice: 267.75,
            bidPrice: 267.7,
            midPrice: 267.725,
            askPrice: 267.75,
            impactBidPrice: 267.62,
            impactMidPrice: 267.7,
            impactAskPrice: 267.76,
            timestamp: '2019-05-31T23:59:58.022Z'
          }
        ]
      },
      {
        table: 'quote',
        action: 'insert',
        data: [{ timestamp: '2019-05-31T23:59:59.942Z', symbol: 'ETHUSD', bidSize: 701, bidPrice: 267.7, askPrice: 267.75, askSize: 62427 }]
      },
      {
        table: 'orderBookL2',
        action: 'partial',
        data: [
          { symbol: 'XBTUSD', id: 8791115350, side: 'Sell', size: 501, price: 88846.5 },
          { symbol: 'XBTUSD', id: 8799021950, side: 'Sell', size: 40, price: 9780.5 },
          { symbol: 'XBTUSD', id: 8799141400, side: 'Sell', size: 61227, price: 8586 },
          { symbol: 'EOSM19', id: 33199989899, side: 'Buy', size: 417, price: 0.0010102 }
        ]
      },
      { table: 'orderBookL2', action: 'update', data: [{ symbol: 'XBTUSD', id: 8799141400, side: 'Sell', size: 91227 }] },
      { table: 'orderBookL2', action: 'delete', data: [{ symbol: 'XBTUSD', id: 8799141400, side: 'Sell' }] },
      {
        table: 'orderBookL2',
        action: 'insert',
        data: [{ symbol: 'EOSM19', id: 33199989898, side: 'Buy', size: 416, price: 0.0010102 }]
      },
      {
        table: 'instrument',
        action: 'update',
        data: [
          {
            symbol: 'ETHUSD',
            openInterest: 58922153
          }
        ]
      },
      {
        table: 'liquidation',
        action: 'insert',
        data: [{ orderID: 'dd9cea25-207c-0dab-15b5-b88da776f500', symbol: 'XBTUSD', side: 'Buy', price: 10106, leavesQty: 9214 }]
      },
      { table: 'liquidation', action: 'delete', data: [{ orderID: 'dd9cea25-207c-0dab-15b5-b88da776f500', symbol: 'XBTUSD' }] },
      {
        table: 'quote',
        action: 'insert',
        data: [
          { timestamp: '2021-10-13T07:07:00.106Z', symbol: 'XBTUSD', bidSize: 2700, bidPrice: 55411, askPrice: 55411.5, askSize: 205100 },
          { timestamp: '2021-10-13T07:07:01.010Z', symbol: 'XBTUSD', bidSize: 700, bidPrice: 55400, askPrice: 55400.5, askSize: 241500 }
        ]
      },
      {
        table: 'orderBookL2',
        action: 'partial',
        keys: ['symbol', 'id', 'side'],
        types: { symbol: 'symbol', id: 'long', side: 'symbol', size: 'long', price: 'float' },
        foreignKeys: { symbol: 'instrument', side: 'side' },
        attributes: { symbol: 'parted', id: 'sorted' },
        filter: { symbol: 'XBTZ21' },
        data: []
      },

      {
        table: 'orderBookL2',
        action: 'partial',
        keys: ['symbol', 'id', 'side'],
        types: { symbol: 'symbol', id: 'long', side: 'symbol', size: 'long', price: 'float', timestamp: 'timestamp' },
        foreignKeys: { symbol: 'instrument', side: 'side' },
        attributes: { symbol: 'grouped' },
        filter: { symbol: 'XBTUSD' },
        data: [
          { symbol: 'XBTUSD', id: 8791115350, side: 'Sell', size: 1000000, price: 42362, timestamp: '2022-02-14T07:59:54.829Z' },
          { symbol: 'XBTUSD', id: 8733748000, side: 'Sell', size: 10000, price: 662520, timestamp: '2022-02-14T07:59:54.829Z' },
          { symbol: 'XBTUSD', id: 8734110000, side: 'Sell', size: 20000, price: 658900, timestamp: '2022-02-14T07:59:54.829Z' }
        ]
      },
      {
        table: 'orderBookL2',
        action: 'insert',
        data: [{ symbol: 'XBTUSD', id: 8791115350, side: 'Buy', size: 20000, price: 42362, timestamp: '2022-02-14T08:06:54.742Z' }]
      },

      {
        table: 'orderBookL2',
        action: 'delete',
        data: [
          { symbol: 'XBTUSD', id: 8733748000, side: 'Sell', timestamp: '2022-02-14T08:34:56.852Z' },
          { symbol: 'XBTUSD', id: 8734110000, side: 'Buy', timestamp: '2022-02-14T08:34:56.913Z' }
        ]
      }
    ]

    const bitmexMapper = createMapper('bitmex')

    for (const message of messages) {
      const mappedMessages = bitmexMapper.map(message, new Date('2019-06-01T00:00:28.6199940Z'))
      snapshot(mappedMessages)
    }
  })

  test('map okex messages', () => {
    const messages = [
      {
        table: 'spot/trade',
        data: [
          {
            instrument_id: 'BCH-USDT',
            price: '328.74',
            side: 'sell',
            size: '0.12',
            timestamp: '2019-08-01T00:00:08.806Z',
            trade_id: '423886239'
          }
        ]
      },

      {
        table: 'spot/depth',
        action: 'partial',
        data: [
          {
            instrument_id: 'BTC-USDT',
            asks: [
              [4084.57, 38, 0, 3],
              [4085.0, 20, 0, 1]
            ],
            bids: [
              [4084.56, 4, 0, 1],
              [4084.5, 29, 0, 1]
            ],
            timestamp: '2019-08-01T00:00:08.930Z'
          }
        ]
      },
      {
        table: 'spot/ticker',
        data: [
          {
            instrument_id: 'TRX-ETH',
            last: '0.0001659',
            best_bid: '0.0001654',
            best_ask: '0.0001659',
            open_24h: '0.0001629',
            high_24h: '0.0001665',
            low_24h: '0.0001629',
            base_volume_24h: '207761417.05',
            quote_volume_24h: '34230.351676558',
            timestamp: '2019-04-01T00:00:27.106Z'
          }
        ]
      },
      {
        table: 'spot/depth_l2_tbt',
        action: 'update',
        data: [
          {
            instrument_id: 'BTC-USDT',
            asks: [],
            bids: [['2.25', '1459', '0', '1']],
            timestamp: '2019-12-03T15:14:59.904Z',
            checksum: 1099728614
          }
        ]
      },
      {
        table: 'spot/trade',
        data: [
          {
            instrument_id: 'BCH-USDT',
            price: '328.74',
            side: 'sell',
            size: '0.12',
            timestamp: '2019-08-01T00:00:08.807Z',
            trade_id: '423886240'
          }
        ]
      },
      {
        table: 'spot/ticker',
        data: [
          {
            instrument_id: 'EOS-USDT',
            last: '2.585',
            last_qty: '27.461',
            best_bid: '2.584',
            best_bid_size: '1574.0289',
            best_ask: '2.585',
            best_ask_size: '849.6017',
            open_24h: '2.625',
            high_24h: '2.652',
            low_24h: '2.565',
            base_volume_24h: '5681140.617',
            quote_volume_24h: '14812717.779',
            timestamp: '2019-12-31T23:59:58.352Z'
          }
        ]
      },
      {
        table: 'spot/ticker',
        data: [
          {
            last: '3.9382',
            open_24h: '3.744',
            best_bid: '3.9383',
            high_24h: '3.9477',
            low_24h: '3.7212',
            open_utc0: '3.744',
            open_utc8: '3.8902',
            base_volume_24h: '3884430.836',
            quote_volume_24h: '15059329.85077',
            best_ask: '3.9385',
            instrument_id: 'EOS-USDT',
            timestamp: '2021-09-30T23:59:59.874Z',
            best_bid_size: '0.350812',
            best_ask_size: '235',
            last_qty: '1.19892'
          }
        ]
      }
    ]
    let okexMapper = createMapper('okex', new Date('2019-12-05'))

    for (const message of messages) {
      const mappedMessages = okexMapper.map(message, new Date('2019-08-01T00:00:02.9970505Z'))
      snapshot(mappedMessages)
    }

    const okexV5Mapper = createMapper('okex', new Date('2021-12-23T00:00:00.000Z'))

    const okexV5Messages = [
      { event: 'subscribe', arg: { channel: 'trades', instId: 'BTC-USDT' } },
      {
        arg: { channel: 'trades', instId: 'CRV-USDT' },
        data: [{ instId: 'CRV-USDT', tradeId: '21300150', px: '3.973', sz: '13.491146', side: 'buy', ts: '1639999319938' }]
      },
      {
        arg: { channel: 'books-l2-tbt', instId: 'BTC-DAI' },
        action: 'snapshot',
        data: [
          {
            asks: [
              ['46167.8', '0.02250534', '0', '3'],
              ['46167.9', '0.00455491', '0', '1']
            ],
            bids: [
              ['46043.4', '0.00375882', '0', '1'],
              ['46043.3', '0.00238905', '0', '1'],
              ['45906.8', '0.0435796', '0', '1']
            ],
            ts: '1639999305247',
            checksum: -1971869027
          }
        ]
      },
      {
        arg: { channel: 'books-l2-tbt', instId: 'ETC-ETH' },
        action: 'update',
        data: [{ asks: [], bids: [['0.00895', '3.5', '0', '1']], ts: '1639999318695', checksum: 386150553 }]
      },
      {
        arg: { channel: 'tickers', instId: 'ACT-USDT' },
        data: [
          {
            instType: 'SPOT',
            instId: 'ACT-USDT',
            last: '0.00718',
            lastSz: '8052.117146',
            askPx: '0.0072',
            askSz: '54969.407534',
            bidPx: '0.00713',
            bidSz: '4092.326',
            open24h: '0.00717',
            high24h: '0.00722',
            low24h: '0.00696',
            sodUtc0: '0.00714',
            sodUtc8: '0.00721',
            volCcy24h: '278377.765301',
            vol24h: '39168761.49997',
            ts: '1639999318686'
          }
        ]
      },
      {
        arg: { channel: 'trades-all', instId: 'BSV-USDT' },
        data: [{ instId: 'BSV-USDT', tradeId: '84834539', px: '42.52', sz: '3.75', side: 'buy', ts: '1697760012017' }]
      }
    ]

    for (const message of okexV5Messages) {
      const mappedMessages = okexV5Mapper.map(message, new Date('2021-12-23T00:00:00.000Z'))
      snapshot(mappedMessages)
    }
  })

  test('map okex-futures messages', () => {
    const messages = [
      {
        table: 'futures/trade',
        data: [
          {
            side: 'sell',
            trade_id: '2578238628528131',
            price: 4061.94,
            qty: 4,
            instrument_id: 'BTC-USD-190628',
            timestamp: '2019-03-31T23:59:59.388Z'
          }
        ]
      },
      {
        table: 'futures/trade',
        data: [
          {
            side: 'buy',
            trade_id: '3269040623943685',
            price: '10209.43',
            qty: '5',
            instrument_id: 'BTC-USD-190927',
            timestamp: '2019-08-01T00:00:01.320Z'
          }
        ]
      },
      {
        table: 'futures/trade',
        data: [
          {
            side: 'sell',
            trade_id: '2578238628528132',
            price: 4061.95,
            qty: 4,
            instrument_id: 'BTC-USD-190628',
            timestamp: '2019-03-31T23:59:59.389Z'
          }
        ]
      },
      {
        table: 'futures/trade',
        data: [
          {
            side: 'buy',
            trade_id: '3269040623943686',
            price: '10209.43',
            qty: '5',
            instrument_id: 'BTC-USD-190927',
            timestamp: '2019-08-01T00:00:01.321Z'
          }
        ]
      },
      {
        table: 'futures/depth',
        action: 'partial',
        data: [
          {
            instrument_id: 'BTC-USD-190405',
            asks: [
              [4084.57, 38, 0, 3],
              [4085.0, 20, 0, 1]
            ],
            bids: [
              [4084.56, 4, 0, 1],
              [4084.5, 29, 0, 1]
            ],
            timestamp: '2019-08-01T00:00:08.930Z'
          }
        ]
      },
      {
        table: 'swap/funding_rate',
        data: [
          {
            estimated_rate: '0.00037',
            funding_rate: '0.00023534',
            funding_time: '2019-08-01T04:00:00.000Z',
            instrument_id: 'BCH-USD-SWAP',
            interest_rate: '0'
          }
        ]
      },

      {
        table: 'futures/mark_price',
        data: [{ instrument_id: 'BTC-USD-190927', mark_price: '10218.61', timestamp: '2019-08-01T00:00:20.869Z' }]
      },
      {
        table: 'futures/ticker',
        data: [
          {
            last: '0.02249',
            best_bid: '0.0225',
            high_24h: '0.02275',
            low_24h: '0.02208',
            volume_24h: '41666',
            open_interest: '24419',
            best_ask: '0.02255',
            instrument_id: 'TRX-USD-190802',
            open_24h: '0.02206',
            timestamp: '2019-08-01T00:02:00.429Z',
            volume_token_24h: '18526456.20275678'
          }
        ]
      },
      {
        table: 'futures/depth_l2_tbt',
        action: 'update',
        data: [
          {
            instrument_id: 'EOS-USD-191206',
            asks: [],
            bids: [['2.25', '1459', '0', '1']],
            timestamp: '2019-12-03T15:14:59.904Z',
            checksum: 1099728614
          }
        ]
      },
      {
        table: 'futures/ticker',
        data: [
          {
            last: '7181.47',
            open_24h: '7237.34',
            best_bid: '7181.22',
            high_24h: '7319.1',
            low_24h: '7131.35',
            volume_24h: '2602513',
            volume_token_24h: '36069.935',
            best_ask: '7181.95',
            open_interest: '530385',
            instrument_id: 'BTC-USD-200103',
            timestamp: '2019-12-31T23:59:59.382Z'
          }
        ]
      },
      {
        table: 'futures/ticker',
        data: [
          {
            last: '7181.47',
            open_24h: '7237.34',
            best_bid: '7181.22',
            high_24h: '7319.1',
            low_24h: '7131.35',
            volume_24h: '2602513',
            volume_token_24h: '36069.935',
            best_ask: '7181.95',
            open_interest: '530385',
            instrument_id: 'BTC-USD-200103',
            timestamp: '2019-12-31T23:59:59.382Z'
          }
        ]
      },
      {
        table: 'futures/ticker',
        data: [
          {
            last: '47.826',
            open_24h: '46.281',
            best_bid: '47.799',
            high_24h: '48.122',
            low_24h: '46.061',
            open_utc0: '46.281',
            open_utc8: '47.314',
            volume_24h: '1737691',
            volume_token_24h: '366790.4051',
            best_ask: '47.837',
            open_interest: '160296.0000000000000000',
            instrument_id: 'ETC-USD-220325',
            timestamp: '2021-09-30T23:59:59.965Z',
            best_bid_size: '112',
            best_ask_size: '20',
            last_qty: '65'
          }
        ]
      }
    ]
    let okexFuturesMapper = createMapper('okex-futures', new Date('2019-12-04'))

    for (const message of messages) {
      const mappedMessages = okexFuturesMapper.map(message, new Date('2019-08-01T00:00:02.9970505Z'))
      snapshot(mappedMessages)
    }

    const messagesTickByTick = [
      {
        table: 'futures/depth_l2_tbt',
        action: 'partial',
        data: [
          {
            instrument_id: 'BTC-USD-191018',
            asks: [['8581.44', '74', '0', '74']],
            bids: [['8581.38', '37', '0', '37']],
            timestamp: '2019-10-10T08:50:14.528Z',
            checksum: -182860440
          }
        ]
      },
      {
        table: 'futures/depth_l2_tbt',
        action: 'update',
        data: [
          {
            instrument_id: 'EOS-USD-191206',
            asks: [],
            bids: [['2.25', '1459', '0', '1']],
            timestamp: '2019-12-03T15:14:59.904Z',
            checksum: 1099728614
          }
        ]
      },
      {
        table: 'futures/depth',
        action: 'partial',
        data: [
          {
            instrument_id: 'BTC-USD-190405',
            asks: [
              [4084.57, 38, 0, 3],
              [4085.0, 20, 0, 1]
            ],
            bids: [
              [4084.56, 4, 0, 1],
              [4084.5, 29, 0, 1]
            ],
            timestamp: '2019-08-01T00:00:08.930Z'
          }
        ]
      },
      {
        table: 'futures/liquidation',
        generated: true,
        data: [
          {
            loss: '0.05612247',
            size: '475',
            price: '655.308',
            created_at: '2020-12-18T00:30:58.559Z',
            type: '3',
            instrument_id: 'ETH-USD-210326'
          }
        ]
      },
      {
        table: 'futures/liquidation',
        generated: true,
        data: [
          {
            loss: '0.00013667',
            size: '8',
            price: '24515.8',
            created_at: '2020-12-18T08:32:34.576Z',
            type: '4',
            instrument_id: 'BTC-USD-210326'
          }
        ]
      }
    ]

    okexFuturesMapper = createMapper('okex-futures', new Date('2019-12-05'))

    for (const message of messagesTickByTick) {
      const mappedMessages = okexFuturesMapper.map(message, new Date('2019-08-01T00:00:02.9970505Z'))
      snapshot(mappedMessages)
    }

    const okexFuturesV5Mapper = createMapper('okex-futures', new Date('2021-12-23T00:00:00.000Z'))

    const okexFuturesV5Messages = [
      { event: 'subscribe', arg: { channel: 'trades', instId: 'ETH-USD-211224' } },
      {
        arg: { channel: 'books-l2-tbt', instId: 'ADA-USDT-211224' },
        action: 'snapshot',
        data: [
          {
            asks: [['1.27898', '65', '0', '1']],
            bids: [
              ['1.27803', '2', '0', '1'],
              ['1.27802', '65', '0', '1']
            ],
            ts: '1640131206623',
            checksum: -44519492
          }
        ]
      },
      {
        arg: { channel: 'trades', instId: 'FIL-USD-220325' },
        data: [{ instId: 'FIL-USD-220325', tradeId: '1271987', px: '36.239', sz: '11', side: 'buy', ts: '1640131185600' }]
      },
      {
        arg: { channel: 'mark-price', instId: 'FIL-USDT-220325' },
        data: [{ instId: 'FIL-USDT-220325', instType: 'FUTURES', markPx: '36.232', ts: '1640131204676' }]
      },
      {
        arg: { channel: 'open-interest', instId: 'FIL-USDT-220325' },
        data: [{ instId: 'FIL-USDT-220325', instType: 'FUTURES', oi: '236870', oiCcy: '23687', ts: '1640131202886' }]
      },
      {
        arg: { channel: 'price-limit', instId: 'XRP-USD-211231' },
        data: [{ buyLmt: '0.98122', instId: 'XRP-USD-211231', instType: 'FUTURES', sellLmt: '0.90546', ts: '1640131201675' }]
      },
      {
        arg: { channel: 'tickers', instId: 'FIL-USDT-220325' },
        data: [
          {
            instType: 'FUTURES',
            instId: 'FIL-USDT-220325',
            last: '36.245',
            lastSz: '5',
            askPx: '36.251',
            askSz: '900',
            bidPx: '36.214',
            bidSz: '240',
            open24h: '35.733',
            high24h: '37.278',
            low24h: '35.132',
            sodUtc0: '36.245',
            sodUtc8: '35.702',
            volCcy24h: '39687.4',
            vol24h: '396874',
            ts: '1640131209045'
          }
        ]
      },
      {
        arg: { channel: 'books-l2-tbt', instId: 'LTC-USDT-220624' },
        action: 'update',
        data: [
          {
            asks: [],
            bids: [
              ['161.26', '6', '0', '1'],
              ['161.24', '0', '0', '0']
            ],
            ts: '1640131256488',
            checksum: -465502296
          }
        ]
      },
      {
        arg: { channel: 'liquidations', instId: 'BTC-USD-220624', generated: true },
        data: [{ bkLoss: '0', bkPx: '51886.2', ccy: '', posSide: 'short', side: 'buy', sz: '12', ts: '1640140210617' }]
      },
      {
        arg: { channel: 'liquidations', instId: 'BTC-USDT-211231', generated: true },
        data: [{ bkLoss: '0', bkPx: '49674.2', ccy: '', posSide: 'short', side: 'buy', sz: '40', ts: '1640140211925' }]
      },
      {
        arg: { channel: 'index-tickers', instId: 'FIL-USDT' },
        data: [
          {
            instId: 'FIL-USDT',
            idxPx: '35.583',
            open24h: '34.558',
            high24h: '35.862',
            low24h: '34.529',
            sodUtc0: '35.309',
            sodUtc8: '34.83',
            ts: '1640140200581'
          }
        ]
      },
      {
        arg: { channel: 'mark-price', instId: 'FIL-USDT-220325' },
        data: [{ instId: 'FIL-USDT-220325', instType: 'FUTURES', markPx: '36.662', ts: '1640140257676' }]
      },
      {
        arg: { channel: 'liquidation-orders', instType: 'FUTURES' },
        data: [
          {
            details: [{ bkLoss: '0', bkPx: '0.55205', ccy: '', posSide: 'short', side: 'buy', sz: '39', ts: '1680173247614' }],
            instFamily: 'XRP-USD',
            instId: 'XRP-USD-230929',
            instType: 'FUTURES',
            uly: 'XRP-USD'
          }
        ]
      },
      {
        arg: { channel: 'liquidation-orders', instType: 'FUTURES' },
        data: [
          {
            details: [{ bkLoss: '0', bkPx: '0.55205', ccy: '', posSide: 'short', side: 'buy', sz: '39', ts: '1680173247614' }],
            instFamily: 'XRP-USD',
            instId: 'XRP-USD-230929',
            instType: 'FUTURES',
            uly: 'XRP-USD'
          }
        ]
      }
    ]

    for (const message of okexFuturesV5Messages) {
      const mappedMessages = okexFuturesV5Mapper.map(message, new Date('2021-12-23T00:00:00.000Z'))
      snapshot(mappedMessages)
    }
  })

  test('map okex-futures X-Perp messages', () => {
    const mapperTimestamp = new Date('2026-08-04T19:14:00.000Z')
    const mapper = createMapper('okex-futures', mapperTimestamp)

    snapshot({
      channels: EXCHANGE_CHANNELS_INFO['okex-futures'],
      filters: normalizeDerivativeTickers('okex-futures', mapperTimestamp).getFilters(['BTC-USD_UM_XPERP-310404'])
    })

    const messages = [
      {
        localTimestamp: new Date('2026-08-04T19:14:00.033Z'),
        message: {
          arg: { channel: 'index-tickers', instId: 'BTC-USD' },
          data: [
            {
              instId: 'BTC-USD',
              idxPx: '64280',
              open24h: '63848.2',
              high24h: '64360.7',
              low24h: '63265.5',
              sodUtc0: '63465.3',
              sodUtc8: '64075.9',
              ts: '1785870839964'
            }
          ]
        }
      },
      {
        localTimestamp: new Date('2026-08-04T19:14:15.773Z'),
        message: {
          arg: { channel: 'funding-rate', instId: 'BTC-USD_UM_XPERP-310404' },
          data: [
            {
              formulaType: 'withRate',
              fundingRate: '-0.0004270396398519',
              fundingTime: '1785888000000',
              impactValue: '10000.0000000000000000',
              instId: 'BTC-USD_UM_XPERP-310404',
              instType: 'FUTURES',
              interestRate: '0.0001000000000000',
              maxFundingRate: '0.00375',
              method: 'current_period',
              minFundingRate: '-0.00375',
              nextFundingRate: '',
              nextFundingTime: '1785916800000',
              premium: '-0.0008949500017283',
              prevFundingTime: '1785859200000',
              settFundingRate: '-0.0001996513270201',
              settState: 'settled',
              ts: '1785870855692'
            }
          ]
        }
      }
    ]

    for (const { message, localTimestamp } of messages) {
      snapshot(mapper.map(message, localTimestamp))
    }
  })

  test('map okex-swap messages', () => {
    const messages = [
      {
        table: 'swap/trade',
        data: [
          {
            instrument_id: 'BCH-USDT',
            price: '328.74',
            side: 'sell',
            size: '0.12',
            timestamp: '2019-08-01T00:00:08.806Z',
            trade_id: '423886239'
          }
        ]
      },
      {
        table: 'swap/depth',
        action: 'update',
        data: [
          {
            instrument_id: 'XRP-USD-SWAP',
            asks: [
              ['0.3198', '264', '0', '5'],
              ['0.3199', '222', '0', '4'],
              ['0.3219', '2014', '0', '2']
            ],
            bids: [
              ['0.3196', '1646', '0', '14'],
              ['0.3195', '1672', '0', '6']
            ],
            timestamp: '2019-08-01T00:00:08.930Z',
            checksum: 1684272782
          }
        ]
      },
      {
        table: 'swap/ticker',
        data: [
          {
            best_ask: '329.3',
            best_bid: '329.29',
            high_24h: '337.89',
            instrument_id: 'BCH-USD-SWAP',
            last: '329.3',
            low_24h: '318.13',
            timestamp: '2019-08-01T00:00:02.483Z',
            volume_24h: '2099540'
          }
        ]
      },
      {
        table: 'swap/funding_rate',
        data: [
          {
            estimated_rate: '0.00037',
            funding_rate: '0.00023534',
            funding_time: '2019-08-01T04:00:00.000Z',
            instrument_id: 'BCH-USD-SWAP',
            interest_rate: '0'
          }
        ]
      },
      { table: 'swap/mark_price', data: [{ instrument_id: 'BCH-USD-SWAP', mark_price: '329.3', timestamp: '2019-08-01T00:00:20.773Z' }] },
      {
        table: 'swap/depth_l2_tbt',
        action: 'update',
        data: [
          {
            instrument_id: 'EOS-USD-191206',
            asks: [],
            bids: [['2.25', '1459', '0', '1']],
            timestamp: '2019-12-03T15:14:59.904Z',
            checksum: 1099728614
          }
        ]
      },
      {
        table: 'swap/trade',
        data: [
          {
            instrument_id: 'BCH-USDT',
            price: '328.74',
            side: 'sell',
            size: '0.12',
            timestamp: '2019-08-01T00:00:08.816Z',
            trade_id: '423886240'
          }
        ]
      },
      {
        table: 'swap/ticker',
        data: [
          {
            last: '9337.7',
            open_24h: '9508.4',
            best_bid: '9336.6',
            high_24h: '9525.3',
            low_24h: '9189',
            volume_24h: '6004144',
            volume_token_24h: '64331.636',
            best_ask: '9336.7',
            open_interest: '2233398',
            instrument_id: 'BTC-USD-SWAP',
            timestamp: '2020-01-31T23:59:53.276Z'
          }
        ]
      },
      {
        table: 'swap/ticker',
        data: [
          {
            last: '11654.5',
            open_24h: '11722.1',
            best_bid: '11654.5',
            high_24h: '11782',
            low_24h: '11580',
            volume_24h: '3590081',
            volume_token_24h: '30713.1647',
            best_ask: '11654.6',
            open_interest: '1322785',
            instrument_id: 'BTC-USD-SWAP',
            timestamp: '2020-09-01T00:00:00.453Z',
            best_bid_size: '3690',
            best_ask_size: '2190',
            last_qty: '2'
          }
        ]
      }
    ]

    let okexSwap = createMapper('okex-swap', new Date('2020-02-07'))

    for (const message of messages) {
      const mappedMessages = okexSwap.map(message, new Date('2019-08-01T00:00:02.9970505Z'))
      snapshot(mappedMessages)
    }

    let messagesWithTickByTickBook = [
      {
        table: 'swap/depth_l2_tbt',
        action: 'update',
        data: [
          {
            instrument_id: 'ETC-USDT-SWAP',
            asks: [['11.749', '0', '0', '0']],
            bids: [],
            timestamp: '2020-02-08T00:01:00.022Z',
            checksum: -229520224
          }
        ]
      },
      {
        table: 'swap/depth',
        action: 'update',
        data: [
          {
            instrument_id: 'ETC-USDT-SWAP',
            asks: [['11.761', '0', '0', '0']],
            bids: [['11.66', '160', '0', '2']],
            timestamp: '2020-02-08T00:01:00.035Z',
            checksum: -229520224
          }
        ]
      },
      {
        table: 'swap/liquidation',
        generated: true,
        data: [{ loss: '0', size: '8', price: '3.523', created_at: '2020-12-18T00:30:58.374Z', type: '3', instrument_id: 'UNI-USD-SWAP' }]
      },
      {
        table: 'swap/liquidation',
        generated: true,
        data: [
          { loss: '0', size: '30', price: '22376.9', created_at: '2020-12-18T00:31:08.794Z', type: '3', instrument_id: 'BTC-USDT-SWAP' }
        ]
      }
    ]

    okexSwap = createMapper('okex-swap', new Date('2020-02-08'))

    for (const message of messagesWithTickByTickBook) {
      const mappedMessages = okexSwap.map(message, new Date('2020-02-08T00:00:02.9970505Z'))
      snapshot(mappedMessages)
    }

    const okexSwapV5Mapper = createMapper('okex-swap', new Date('2021-12-23T00:00:00.000Z'))

    const okexSwapV5Messages = [
      {
        arg: { channel: 'books-l2-tbt', instId: 'REN-USDT-SWAP' },
        action: 'update',
        data: [
          {
            asks: [['0.65442', '14', '0', '2']],
            bids: [
              ['0.65441', '1', '0', '1'],
              ['0.65418', '0', '0', '0']
            ],
            ts: '1640131236035',
            checksum: 2017579879
          }
        ]
      },
      {
        arg: { channel: 'funding-rate', instId: 'WNCG-USDT-SWAP' },
        data: [
          {
            fundingRate: '0.00048105',
            fundingTime: '1640131200000',
            instId: 'WNCG-USDT-SWAP',
            instType: 'SWAP',
            nextFundingRate: '0.00114'
          }
        ]
      },
      {
        arg: { channel: 'trades', instId: 'BTC-USDT-SWAP' },
        data: [{ instId: 'BTC-USDT-SWAP', tradeId: '148266905', px: '48938.5', sz: '5', side: 'buy', ts: '1640131236050' }]
      },
      {
        arg: { channel: 'tickers', instId: 'WNCG-USDT-SWAP' },
        data: [
          {
            instType: 'SWAP',
            instId: 'WNCG-USDT-SWAP',
            last: '2.1729',
            lastSz: '0',
            askPx: '2.1738',
            askSz: '168',
            bidPx: '2.1737',
            bidSz: '2',
            open24h: '2.164',
            high24h: '2.25',
            low24h: '2.1493',
            sodUtc0: '2.1718',
            sodUtc8: '2.1644',
            volCcy24h: '803940',
            vol24h: '803940',
            ts: '1640131263109'
          }
        ]
      },
      {
        arg: { channel: 'index-tickers', instId: 'WNCG-USDT' },
        data: [
          {
            instId: 'WNCG-USDT',
            idxPx: '2.1675',
            open24h: '2.1599',
            high24h: '2.2499',
            low24h: '2.1524',
            sodUtc0: '2.1658',
            sodUtc8: '2.1641',
            ts: '1640131290649'
          }
        ]
      },
      {
        arg: { channel: 'mark-price', instId: 'WNCG-USDT-SWAP' },
        data: [{ instId: 'WNCG-USDT-SWAP', instType: 'SWAP', markPx: '2.1729', ts: '1640131259180' }]
      },
      {
        arg: { channel: 'open-interest', instId: 'WNCG-USDT-SWAP' },
        data: [{ instId: 'WNCG-USDT-SWAP', instType: 'SWAP', oi: '644195', oiCcy: '644195', ts: '1640131258756' }]
      },
      {
        arg: { channel: 'funding-rate', instId: 'SOS-USDT-SWAP' },
        data: [{ fundingTime: '1640851200000', instId: 'SOS-USDT-SWAP', instType: 'SWAP', nextFundingRate: '0.0003' }]
      },
      {
        arg: { channel: 'bbo-tbt', instId: 'BTC-USDT-SWAP' },
        data: [{ asks: [['38632.4', '727', '0', '22']], bids: [['38632.3', '990', '0', '22']], ts: '1651761120004' }]
      }
    ]
    for (const message of okexSwapV5Messages) {
      const mappedMessages = okexSwapV5Mapper.map(message, new Date('2021-12-23T00:00:00.000Z'))
      snapshot(mappedMessages)
    }

    const okexV5WithBookTickerMessages = [
      {
        arg: { channel: 'bbo-tbt', instId: 'BTC-USDT-SWAP' },
        data: [{ asks: [['38632.4', '727', '0', '22']], bids: [['38632.3', '990', '0', '22']], ts: '1651761120004' }]
      },
      {
        arg: { channel: 'tickers', instId: 'WNCG-USDT-SWAP' },
        data: [
          {
            instType: 'SWAP',
            instId: 'WNCG-USDT-SWAP',
            last: '2.1729',
            lastSz: '0',
            askPx: '2.1738',
            askSz: '168',
            bidPx: '2.1737',
            bidSz: '2',
            open24h: '2.164',
            high24h: '2.25',
            low24h: '2.1493',
            sodUtc0: '2.1718',
            sodUtc8: '2.1644',
            volCcy24h: '803940',
            vol24h: '803940',
            ts: '1640131263109'
          }
        ]
      }
    ]

    const okexWithBookTickerMapper = createMapper('okex-swap', new Date('2022-05-06T00:00:00.000Z'))

    for (const message of okexV5WithBookTickerMessages) {
      const mappedMessages = okexWithBookTickerMapper.map(message, new Date('2022-05-06T00:00:00.000Z'))
      snapshot(mappedMessages)
    }
  })

  test('map okex USDC contracts before and after index migration', () => {
    const usdcIndexSwitchDate = new Date('2023-04-10T08:40:00.000Z')
    snapshot({
      switchDates: normalizeDerivativeTickers.getSwitchDates('okex-swap'),
      legacyFilters: normalizeDerivativeTickers('okex-swap', new Date(usdcIndexSwitchDate.valueOf() - 1)).getFilters(['BTC-USDC-SWAP']),
      currentFilters: normalizeDerivativeTickers('okex-swap', usdcIndexSwitchDate).getFilters(['BTC-USDC-SWAP'])
    })

    const legacyMapper = createMapper('okex-swap', new Date('2023-04-09T12:00:00.000Z'))
    const legacyMessages = [
      {
        localTimestamp: new Date('2023-04-09T12:00:00.340Z'),
        message: {
          arg: { channel: 'index-tickers', instId: 'BTC-USD' },
          data: [
            {
              instId: 'BTC-USD',
              idxPx: '27938.9',
              open24h: '28028.2',
              high24h: '28095',
              low24h: '27816.7',
              sodUtc0: '27949.5',
              sodUtc8: '28030.2',
              ts: '1681041600310'
            }
          ]
        }
      },
      {
        localTimestamp: new Date('2023-04-09T12:00:00.640Z'),
        message: {
          arg: { channel: 'tickers', instId: 'BTC-USDC-SWAP' },
          data: [
            {
              instType: 'SWAP',
              instId: 'BTC-USDC-SWAP',
              last: '27927.4',
              lastSz: '50',
              askPx: '27933.3',
              askSz: '2068',
              bidPx: '27933.2',
              bidSz: '6538',
              open24h: '28028.4',
              high24h: '28095.6',
              low24h: '27800',
              sodUtc0: '27947.8',
              sodUtc8: '28024',
              volCcy24h: '77.6509',
              vol24h: '776509',
              ts: '1681041600614'
            }
          ]
        }
      }
    ]

    for (const { message, localTimestamp } of legacyMessages) {
      snapshot(legacyMapper.map(message, localTimestamp))
    }

    const currentMapper = createMapper('okex-swap', new Date('2023-04-20T12:00:00.000Z'))
    const currentMessages = [
      {
        localTimestamp: new Date('2023-04-20T12:00:00.119Z'),
        message: {
          arg: { channel: 'index-tickers', instId: 'BTC-USDC' },
          data: [
            {
              instId: 'BTC-USDC',
              idxPx: '28621.8',
              open24h: '29320.6',
              high24h: '29519',
              low24h: '28577.4',
              sodUtc0: '28818.9',
              sodUtc8: '29285.1',
              ts: '1681992000093'
            }
          ]
        }
      },
      {
        localTimestamp: new Date('2023-04-20T12:00:00.129Z'),
        message: {
          arg: { channel: 'tickers', instId: 'BTC-USDC-SWAP' },
          data: [
            {
              instType: 'SWAP',
              instId: 'BTC-USDC-SWAP',
              last: '28620.3',
              lastSz: '241',
              askPx: '28618.8',
              askSz: '1200',
              bidPx: '28618.7',
              bidSz: '600',
              open24h: '29303.8',
              high24h: '29514.3',
              low24h: '28543.6',
              sodUtc0: '28808',
              sodUtc8: '29294.4',
              volCcy24h: '430.701',
              vol24h: '4307010',
              ts: '1681992000108'
            }
          ]
        }
      },
      {
        localTimestamp: new Date('2023-04-20T12:00:00.314Z'),
        message: {
          arg: { channel: 'index-tickers', instId: 'BTC-USD' },
          data: [
            {
              instId: 'BTC-USD',
              idxPx: '28612.1',
              open24h: '29303.7',
              high24h: '29515.3',
              low24h: '28575.5',
              sodUtc0: '28816.6',
              sodUtc8: '29283',
              ts: '1681992000222'
            }
          ]
        }
      },
      {
        localTimestamp: new Date('2023-04-20T12:00:04.362Z'),
        message: {
          arg: { channel: 'tickers', instId: 'BTC-USDC-SWAP' },
          data: [
            {
              instType: 'SWAP',
              instId: 'BTC-USDC-SWAP',
              last: '28595.6',
              lastSz: '170',
              askPx: '28599.1',
              askSz: '279',
              bidPx: '28595.6',
              bidSz: '179',
              open24h: '29303.8',
              high24h: '29514.3',
              low24h: '28543.6',
              sodUtc0: '28808',
              sodUtc8: '29294.4',
              volCcy24h: '431.7432',
              vol24h: '4317432',
              ts: '1681992004315'
            }
          ]
        }
      }
    ]

    for (const { message, localTimestamp } of currentMessages) {
      snapshot(currentMapper.map(message, localTimestamp))
    }
  })

  test('map okex-options messages', () => {
    const messages = [
      {
        table: 'option/depth',
        action: 'partial',
        data: [
          {
            instrument_id: 'BTC-USD-200207-8500-P',
            asks: [['0.0005', '305', '0', '1']],
            bids: [],
            timestamp: '2020-02-06T23:42:51.121Z',
            checksum: 1274182169
          }
        ]
      },
      {
        table: 'option/depth_l2_tbt',
        action: 'update',
        data: [
          {
            instrument_id: 'BTC-USD-200327-12000-P',
            asks: [
              ['0.234', '0', '0', '0'],
              ['0.2345', '100', '0', '1']
            ],
            bids: [],
            timestamp: '2020-02-08T00:00:28.101Z',
            checksum: 1704544030
          }
        ]
      },
      {
        table: 'option/summary',
        data: [
          {
            instrument_id: 'ETH-USD-200925-240-P',
            underlying: 'ETH-USD',
            best_ask: '0.153',
            best_bid: '0.1465',
            best_ask_size: '505',
            best_bid_size: '505',
            change_rate: '0',
            delta: '-0.5402682903',
            gamma: '1.4602562596',
            high_24h: '0.153',
            highest_buy: '0.3565',
            realized_vol: '0',
            bid_vol: '0.7495',
            ask_vol: '0.7813',
            mark_vol: '0.7637',
            last: '0.153',
            leverage: '6.6989',
            low_24h: '0.153',
            lowest_sell: '0.0005',
            mark_price: '0.14927916',
            theta: '-0.0007332882',
            vega: '0.002094302',
            volume_24h: '0',
            open_interest: '1',
            estimated_price: '0',
            timestamp: '2020-06-08T12:52:00.000Z'
          }
        ]
      },

      {
        table: 'index/ticker',
        data: [
          {
            last: '243.11',
            open_24h: '237.943',
            high_24h: '245.43',
            low_24h: '234.661',
            instrument_id: 'ETH-USD',
            timestamp: '2020-06-08T12:52:00.802Z'
          }
        ]
      },
      {
        table: 'option/summary',
        data: [
          {
            instrument_id: 'ETH-USD-200925-240-P',
            underlying: 'ETH-USD',
            best_ask: '0.153',
            best_bid: '0.1465',
            best_ask_size: '505',
            best_bid_size: '505',
            change_rate: '0',
            delta: '-0.5401157512',
            gamma: '1.460028096',
            high_24h: '0.153',
            highest_buy: '0.3565',
            realized_vol: '0',
            bid_vol: '0.7507',
            ask_vol: '0.7813',
            mark_vol: '0.7637',
            last: '0.153',
            leverage: '6.7017',
            low_24h: '0.153',
            lowest_sell: '0.0005',
            mark_price: '0.14921543',
            theta: '-0.0007332464',
            vega: '0.0020941549',
            volume_24h: '0',
            open_interest: '1',
            estimated_price: '0',
            timestamp: '2020-06-08T12:52:03.000Z'
          }
        ]
      },
      {
        table: 'option/summary',
        data: [
          {
            instrument_id: 'ETH-USD-200925-180-C',
            underlying: 'ETH-USD',
            best_ask: '0.3325',
            best_bid: '0.3065',
            best_ask_size: '55',
            best_bid_size: '25',
            change_rate: '0',
            delta: '0.5085224419',
            gamma: '0.0821676388',
            high_24h: '0',
            highest_buy: '0.514',
            realized_vol: '0',
            bid_vol: '0.6934',
            ask_vol: '0.8814',
            mark_vol: '0.7875',
            last: '0',
            leverage: '3.1339',
            low_24h: '0',
            lowest_sell: '0.124',
            mark_price: '0.31908882',
            theta: '-0.0004980699',
            vega: '0.0013866212',
            volume_24h: '0',
            open_interest: '0',
            estimated_price: '0',
            timestamp: '2020-06-08T12:52:00.000Z'
          }
        ]
      },
      {
        table: 'option/summary',
        data: [
          {
            instrument_id: 'BTC-USD-200605-9250-P',
            underlying: 'BTC-USD',
            best_ask: '0.018',
            best_bid: '0.0165',
            best_ask_size: '4',
            best_bid_size: '50',
            change_rate: '0.1212',
            delta: '-0.3860939252',
            gamma: '5.6271994199',
            high_24h: '0.019',
            highest_buy: '0.068',
            realized_vol: '0',
            bid_vol: '0.6055',
            ask_vol: '0.6348',
            mark_vol: '0.6595',
            last: '0.0185',
            leverage: '53.0011',
            low_24h: '0.0135',
            lowest_sell: '0.0005',
            mark_price: '0.01886752',
            theta: '-0.0031224769',
            vega: '0.0004103337',
            volume_24h: '82',
            open_interest: '486',
            estimated_price: '0',
            timestamp: '2020-06-01T00:00:39.117Z'
          }
        ]
      },
      {
        table: 'option/depth_l2_tbt',
        action: 'update',
        data: [
          {
            instrument_id: 'BTC-USD-200710-8750-C',
            asks: [],
            bids: [],
            timestamp: '2020-07-01T00:00:51.209Z',
            checksum: 1490116368
          }
        ]
      },
      {
        table: 'option/summary',
        data: [
          {
            instrument_id: 'ETH-USD-200724-190-C',
            underlying: 'ETH-USD',
            best_ask: '',
            best_bid: '',
            best_ask_size: '0',
            best_bid_size: '0',
            change_rate: '0',
            delta: '',
            gamma: '',
            high_24h: '0',
            highest_buy: '',
            realized_vol: '0',
            bid_vol: '',
            ask_vol: '',
            mark_vol: '1.6437',
            last: '0',
            leverage: '',
            low_24h: '0',
            lowest_sell: '',
            mark_price: '',
            theta: '',
            vega: '0',
            volume_24h: '0',
            open_interest: '0',
            estimated_price: '0',
            timestamp: '2020-07-24T07:00:00.001Z'
          }
        ]
      },
      {
        table: 'option/summary',
        data: [
          {
            instrument_id: 'ETH-USD-200724-310-P',
            underlying: 'ETH-USD',
            best_ask: '',
            best_bid: '',
            best_ask_size: '0',
            best_bid_size: '0',
            change_rate: '0',
            delta: '-∞',
            gamma: '∞',
            high_24h: '0',
            highest_buy: '4611686018427388',
            realized_vol: '0',
            bid_vol: '',
            ask_vol: '',
            mark_vol: '2.5227',
            last: '0',
            leverage: '0',
            low_24h: '0',
            lowest_sell: '4611686018427388',
            mark_price: '∞',
            theta: '∞',
            vega: '0',
            volume_24h: '0',
            open_interest: '0',
            estimated_price: '0',
            timestamp: '2020-07-24T07:00:00.001Z'
          }
        ]
      },
      {
        table: 'option/ticker',
        data: [
          {
            last: '0.0315',
            open_24h: '0.0295',
            best_bid: '0.0285',
            high_24h: '0.0315',
            low_24h: '0.0295',
            volume_24h: '10',
            volume_token_24h: '1',
            best_ask: '0.0305',
            open_interest: '354',
            instrument_id: 'BTC-USD-200327-8000-P',
            timestamp: '2020-01-31T23:59:06.622Z',
            best_bid_size: '405',
            best_ask_size: '305',
            last_qty: '0'
          }
        ]
      }
    ]

    let okexOptions = createMapper('okex-options', new Date('2020-02-07'))

    for (const message of messages) {
      const mappedMessages = okexOptions.map(message, new Date('2019-08-01T00:00:02.9970505Z'))
      snapshot(mappedMessages)
    }

    okexOptions = createMapper('okex-options', new Date('2020-02-08'))

    for (const message of messages) {
      const mappedMessages = okexOptions.map(message, new Date('2020-02-08T00:00:02.9970505Z'))
      snapshot(mappedMessages)
    }

    const okexOptionsV5Mapper = createMapper('okex-options', new Date('2021-12-23T00:00:00.000Z'))

    const okexOptionsV5Messages = [
      {
        arg: { channel: 'books-l2-tbt', instId: 'ETH-USD-220128-3500-C' },
        action: 'update',
        data: [
          {
            asks: [
              ['0.1795', '500', '0', '1'],
              ['0.18', '0', '0', '0']
            ],
            bids: [],
            ts: '1640001600039',
            checksum: 496416989
          }
        ]
      },
      {
        arg: { channel: 'index-tickers', instId: 'ETH-USD' },
        data: [
          {
            instId: 'ETH-USD',
            idxPx: '3814.05',
            open24h: '3928.05',
            high24h: '3999.49',
            low24h: '3764.14',
            sodUtc0: '3925.3',
            sodUtc8: '3927.32',
            ts: '1640001659508'
          }
        ]
      },
      {
        arg: { channel: 'open-interest', instId: 'ETH-USD-211231-9600-C' },
        data: [{ instId: 'ETH-USD-211231-9600-C', instType: 'OPTION', oi: '36', oiCcy: '3.6', ts: '1640183217591' }]
      },
      {
        arg: { channel: 'mark-price', instId: 'ETH-USD-211231-9600-C' },
        data: [{ instId: 'ETH-USD-211231-9600-C', instType: 'OPTION', markPx: '3.8005764218904408', ts: '1640183727000' }]
      },
      {
        arg: { channel: 'tickers', instId: 'ETH-USD-211231-9600-C' },
        data: [
          {
            instType: 'OPTION',
            instId: 'ETH-USD-211231-9600-C',
            last: '0.006',
            lastSz: '0',
            askPx: '0.0005',
            askSz: '111',
            bidPx: '',
            bidSz: '',
            open24h: '0.006',
            high24h: '0.006',
            low24h: '0.006',
            sodUtc0: '0.006',
            sodUtc8: '0.006',
            volCcy24h: '0',
            vol24h: '0',
            ts: '1640001603301'
          }
        ]
      },
      {
        arg: { channel: 'opt-summary', uly: 'ETH-USD' },
        data: [
          {
            instType: 'OPTION',
            instId: 'ETH-USD-211222-4000-C',
            uly: 'ETH-USD',
            delta: '0.1975745164',
            gamma: '4.7290833601',
            vega: '0.0002005415',
            theta: '-0.004262964',
            lever: '162.472613953',
            markVol: '0.7794507758',
            bidVol: '0.7421960156',
            askVol: '0.8203208593',
            realVol: '',
            deltaBS: '0.2038286081',
            gammaBS: '0.0013437829',
            thetaBS: '-16.4798150221',
            vegaBS: '0.7647227087',
            ts: '1640001659301'
          },
          {
            instType: 'OPTION',
            instId: 'ETH-USD-211231-9600-C',
            uly: 'ETH-USD',
            delta: '0.0034043137',
            gamma: '0.0275368426',
            vega: '0.0000192452',
            theta: '-0.0001676198',
            lever: '2000',
            markVol: '1.8880399194',
            bidVol: '',
            askVol: '1.9531310937',
            realVol: '',
            deltaBS: '0.0037586392',
            gammaBS: '0.0000090065',
            thetaBS: '-0.6403023344',
            vegaBS: '0.0733893466',
            ts: '1640001659181'
          }
        ]
      },
      {
        arg: { channel: 'trades', instId: 'BTC-USD-211224-56000-C' },
        data: [{ instId: 'BTC-USD-211224-56000-C', tradeId: '376', px: '0.0005', sz: '1', side: 'buy', ts: '1640001607045' }]
      },
      {
        arg: { channel: 'opt-summary', uly: 'ETH-USD' },
        data: [
          {
            instType: 'OPTION',
            instId: 'ETH-USD-211227-4150-P',
            uly: 'ETH-USD',
            delta: '-1.0127414362',
            gamma: '5.1005664647',
            vega: '0.0000045884',
            theta: '-0.0002998793',
            lever: '0',
            markVol: '1.30710927',
            bidVol: '',
            askVol: '5',
            realVol: '',
            deltaBS: '-0.9826286266',
            gammaBS: '0.000755397',
            thetaBS: '-43.7640140001',
            vegaBS: '0.0186786885',
            ts: '1640588400390'
          }
        ]
      }
    ]

    for (const message of okexOptionsV5Messages) {
      const mappedMessages = okexOptionsV5Mapper.map(message, new Date('2021-12-23T00:00:00.000Z'))
      snapshot(mappedMessages)
    }
  })

  test('map bitfinex messages', () => {
    const messages = [
      [6957, 'tu', [382490248, 1564617600489, 0.43426, 218.74], 11, 1564617600570],
      { event: 'subscribed', channel: 'trades', chanId: 89, symbol: 'tBTCUSD', pair: 'BTCUSD' },
      [89, [[382489562, 1564617598688, 0.01302607, 10088]], 1, 1564617600401],
      [89, 'te', [382489563, 1564617600709, 0.00705845, 10087.98969503], 18, 1564617600784],
      [89, 'tu', [382489563, 1564617600709, 0.00705845, 10087.98969503], 19, 1564617600834],

      { event: 'subscribed', channel: 'book', chanId: 6959, symbol: 'tETHUSD', prec: 'P0', freq: 'F0', len: '100', pair: 'ETHUSD' },

      [
        6959,
        [
          [216, 2, 31.52],
          [218.75, 1, -13.33333333],
          [218.76, 1, -2]
        ],
        10,
        1564617600541
      ],
      [6959, [219.11, 3, -18.10913638], 45, 1564617601214],
      [6959, [218.99, 0, -1], 61, 1564617601769],
      [6959, [218.03, 0, 1], 430, 1564617602483],

      [6959, 'hb', 3603, 1569715249702],
      { event: 'subscribed', channel: 'ticker', chanId: 103542, symbol: 'tBTCUSD', pair: 'BTCUSD' },
      [
        94952,
        [
          0.00002271, 657877.4673439099, 0.00002274, 197418.99101772, -0.00000177, -0.0177, 0.00002276, 81802.36928943, 0.00002453,
          0.00002276
        ],
        9797,
        1633910436166,
        'ticker',
        'MATIC:BTC'
      ],
      { event: 'subscribed', channel: 'ticker', chanId: 129136, symbol: 'fBTC', currency: 'BTC' },

      [
        129136,
        [
          0.000012589041095890411,
          0.00000788,
          90,
          150.27107061000004,
          4.5e-7,
          2,
          1775.8614332800003,
          -0.00000245,
          -0.0245,
          9e-7,
          6320.78681972,
          0.00001729,
          1e-8,
          null,
          null,
          14121.77787059
        ],
        92,
        1633910430074,
        'ticker',
        'BTC'
      ]
    ]
    const bitfinex = createMapper('bitfinex')
    for (const message of messages) {
      const mappedMessages = bitfinex.map(message, new Date('2019-08-01T00:00:02.4965581Z'))
      snapshot(mappedMessages)
    }
  })

  test('map bitfinex book ticker messages with trailing null placeholder', () => {
    const bitfinex = createMapper('bitfinex')
    const mappedMessages = bitfinex.map(
      [
        147794,
        [71741, 0.26742262, 71760, 1.22665447, 647, 0.00909896, 71754, 900.8715945, 73120, 70434, null],
        1,
        1775779200144,
        'ticker',
        'BTCUSD'
      ],
      new Date('2026-04-10T00:00:00.164Z')
    )

    snapshot(mappedMessages)
  })

  test('ignore bitfinex funding ticker messages for book ticker', () => {
    const bitfinex = createMapper('bitfinex')
    const mappedMessages = bitfinex.map(
      [
        129136,
        [
          0.000012589041095890411,
          0.00000788,
          90,
          150.27107061000004,
          4.5e-7,
          2,
          1775.8614332800003,
          -0.00000245,
          -0.0245,
          9e-7,
          6320.78681972,
          0.00001729,
          1e-8,
          null,
          null,
          14121.77787059
        ],
        92,
        1633910430074,
        'ticker',
        'BTC'
      ],
      new Date('2021-10-10T23:20:30.074Z')
    )

    snapshot(mappedMessages)
  })

  test('map bitfinex derivatives messages', () => {
    const messages = [
      { event: 'subscribed', channel: 'status', chanId: 127758, key: 'deriv:tBTCF0:USTF0' },
      [127758, [1569715201000, null, 173.535, 173.57, null, 101052.04082882, null, 1569744000000, 0, 0, null, null], 7, 1569715201369],
      [127758, 'hb', 3603, 1569715249702],
      [
        127758,
        [1569801649000, null, 8090.5, 8051.45, null, 101052.31005666, null, 1569830400000, 0.00000843, 16, null, 0.00196337],
        3256,
        1569801652225
      ],
      [
        127758,
        [
          1570492830000,
          null,
          8192.7,
          8197.3,
          null,
          101120.80328179,
          null,
          1570521600000,
          -1.4e-7,
          9,
          null,
          0,
          null,
          null,
          8196.973333333333
        ],
        1116,
        1570492832311
      ],
      [
        127758,
        [
          1570493698000,
          null,
          8210.5,
          8208.45,
          null,
          101120.80328179,
          null,
          1570521600000,
          0.00000725,
          296,
          null,
          0,
          null,
          null,
          8208.893333333333
        ],
        243027,
        1570493699520
      ],
      [
        12778,
        [
          1570493698000,
          null,
          8210.5,
          8208.45,
          null,
          101120.80328179,
          null,
          1570521600000,
          0.00000725,
          296,
          null,
          0,
          null,
          null,
          8208.893333333333
        ],
        243027,
        1570493699520
      ],
      [23918, [9163.7, 0, 1], 961871, 1590596820151, 'book', 'BTCF0:USTF0'],
      [23917, [45761787004, 9170, -0.06039856], 961865, 1590596820150, 'raw_book', 'BTCF0:USTF0'],
      [
        23928,
        [
          1590596819000,
          null,
          9166.30324769,
          9169.35,
          null,
          1372762.95402242,
          null,
          1590624000000,
          -0.00001415,
          533,
          null,
          0,
          null,
          null,
          9170.3525,
          null,
          null,
          3005.25851857
        ],
        962044,
        1590596820986,
        'status',
        'BTCF0:USTF0'
      ],
      [23925, 'hb', 924771, 1590596648661, 'trades', 'BTCDOMF0:USTF0'],
      [23916, 'te', [452025730, 1590593199934, 0.005, 9135.5], 11125, 1590593199956, 'trades', 'BTCF0:USTF0'],
      [23916, 'tu', [452025730, 1590593199934, 0.005, 9135.5], 11141, 1590593199986, 'trades', 'BTCF0:USTF0'],
      [
        386841,
        [['pos', 143683674, 1593522802742, null, 'tBTCF0:USTF0', 0.00268657, 9135.972557016, null, 0, 1, null, 9080]],
        7,
        1593566593351,
        'liquidations',
        'global'
      ],
      [386841, 'hb', 2043, 1593566613422, 'liquidations', 'global'],
      [
        386841,
        [['pos', 143683674, 1593522802742, null, 'tBTCF0:USTF0', 0.00268657, 9135.972557016, null, 0, 1, null, 9080]],
        7,
        1593566593351
      ],
      {
        event: 'subscribed',
        channel: 'status',
        chanId: 386841,
        key: 'liq:global'
      },
      [
        386841,
        [['pos', 143683674, 1593522802742, null, 'tBTCF0:USTF0', 0.00268657, 9135.972557016, null, 0, 1, null, 9080]],
        7,
        1593566593351
      ],
      [
        907,
        [['pos', 143679087, 1594036710543, null, 'tETHF0:USTF0', -4.56671421, 222.248906484356, null, 1, 1, null, 235.52]],
        1206215,
        1594036710595,
        'liquidations',
        'global'
      ],
      [
        907,
        [['pos', 143679087, 1594036710534, null, 'tETHF0:USTF0', -8.6007, 222.248906484356, null, 0, 1, null, null]],
        1206216,
        1594036710596,
        'liquidations',
        'global'
      ]
    ]

    const bitfinexDerivativesMapper = createMapper('bitfinex-derivatives')
    for (const message of messages) {
      const mappedMessages = bitfinexDerivativesMapper.map(message, new Date('2019-08-01T00:00:02.4965581Z'))

      snapshot(mappedMessages)
    }
  })

  test('ignore Bitfinex spot margin liquidations in the derivatives feed', () => {
    const mapper = createMapper('bitfinex-derivatives')
    const message = [
      1459,
      [['pos', 193578126, 1790426779162, null, 'tIOTUSD', -13.9466, 0.04529, null, 0, 1, null, null]],
      2482474,
      1790426779196,
      'liquidations',
      'global'
    ]

    assert.deepEqual(mapper.map(message, new Date('2026-09-26T12:46:19.208Z')), [])
  })

  test('map aster messages', () => {
    const asterMapper = createMapper('aster', new Date())
    const localTimestamp = new Date('2026-07-29T00:00:01.000Z')

    snapshot(
      asterMapper.map(
        {
          stream: 'btcusdt@trade',
          data: {
            e: 'trade',
            E: 1591261236000,
            s: 'BTCUSDT',
            t: 12345,
            p: '5.1',
            q: '0.2',
            T: 1591261235999,
            m: true
          }
        },
        localTimestamp
      )
    )

    snapshot(
      asterMapper.map(
        {
          stream: 'btcusdt@depthSnapshot',
          generated: true,
          data: {
            lastUpdateId: 100,
            bids: [['5.0', '1.2']],
            asks: [['5.2', '2.4']],
            T: 1591261236000
          }
        },
        localTimestamp
      )
    )

    snapshot(
      asterMapper.map(
        {
          stream: 'btcusdt@depth@0ms',
          data: {
            e: 'depthUpdate',
            E: 1591261236100,
            T: 1591261236099,
            s: 'BTCUSDT',
            U: 120,
            u: 122,
            pu: 100,
            b: [['5.1', '3']],
            a: [['5.3', '4']]
          }
        },
        localTimestamp
      )
    )

    snapshot(
      asterMapper.map(
        {
          stream: 'btcusdt@depth@0ms',
          data: {
            e: 'depthUpdate',
            E: 1591261236200,
            T: 1591261236199,
            s: 'BTCUSDT',
            U: 130,
            u: 131,
            pu: 122,
            b: [['5.4', '6']],
            a: []
          }
        },
        localTimestamp
      )
    )

    snapshot(
      asterMapper.map(
        {
          stream: 'btcusdt@bookTicker',
          data: {
            u: 400900217,
            s: 'BTCUSDT',
            b: '5.1',
            B: '1.2',
            a: '5.2',
            A: '2.4'
          }
        },
        localTimestamp
      )
    )
  })

  test('map aster futures messages', () => {
    const asterFuturesMapper = createMapper('aster-futures', new Date())
    const localTimestamp = new Date('2026-08-03T10:00:00.000Z')

    assert.deepEqual(normalizeTrades('aster-futures', localTimestamp).getFilters(['BTCUSDT']), [{ channel: 'trade', symbols: ['btcusdt'] }])
    assert.deepEqual(normalizeDerivativeTickers('aster-futures', localTimestamp).getFilters(['BTCUSDT']), [
      { channel: 'markPrice', symbols: ['btcusdt'] },
      { channel: 'ticker', symbols: ['btcusdt'] },
      { channel: 'openInterest', symbols: ['btcusdt'] }
    ])
    snapshot(
      asterFuturesMapper.map(
        {
          stream: 'btcusdt@trade',
          data: {
            e: 'trade',
            E: 1568693103463,
            s: 'BTCUSDT',
            t: 181350,
            p: '10224.50',
            q: '0.125',
            T: 1568693103462,
            m: true
          }
        },
        localTimestamp
      )
    )

    assert.deepEqual(
      asterFuturesMapper.map(
        {
          stream: 'dogeusdt@trade',
          data: {
            e: 'trade',
            E: 1787302843505,
            T: 1787302843450,
            s: 'DOGEUSDT',
            t: 21955616,
            p: '0.086245',
            q: '3894',
            X: 'INSURANCE_FUND',
            m: true
          }
        },
        localTimestamp
      ),
      []
    )

    assert.deepEqual(
      asterFuturesMapper.map(
        {
          stream: 'btcusdt@aggTrade',
          data: {
            e: 'aggTrade',
            E: 1568693103463,
            s: 'BTCUSDT',
            a: 181349,
            p: '10223.74',
            q: '0.236',
            f: 181349,
            l: 181349,
            T: 1568693103463,
            m: false
          }
        },
        localTimestamp
      ),
      []
    )

    snapshot(
      asterFuturesMapper.map(
        {
          stream: 'btcusdt@depth@0ms',
          data: {
            e: 'depthUpdate',
            E: 1573948821952,
            T: 1573948821948,
            s: 'BTCUSDT',
            U: 687687944,
            u: 687687946,
            pu: 687687943,
            b: [['8493.78', '0.162']],
            a: [['4096.00000000', '2.42541900']]
          }
        },
        localTimestamp
      )
    )

    const asterFuturesOpenInterestMapper = createMapper('aster-futures', new Date())
    snapshot(
      asterFuturesOpenInterestMapper.map(
        {
          stream: 'btcusdt@openInterest',
          generated: true,
          data: {
            symbol: 'BTCUSDT',
            openInterest: '6196.323',
            time: 1787059914451
          }
        },
        localTimestamp
      )
    )

    snapshot(
      asterFuturesMapper.map(
        {
          stream: 'btcusdt@depthSnapshot',
          generated: true,
          data: {
            lastUpdateId: 687687945,
            bids: [['8488.36', '1.501']],
            asks: [['4096.00000000', '1.42541900']]
          }
        },
        localTimestamp
      )
    )

    const asterFuturesOverlapEdgeMapper = createMapper('aster-futures', new Date())
    assert.equal(
      asterFuturesOverlapEdgeMapper.map(
        {
          stream: 'ethusdt@depthSnapshot',
          generated: true,
          data: {
            lastUpdateId: 200,
            bids: [['10', '1']],
            asks: [['11', '2']]
          }
        },
        localTimestamp
      ).length,
      1
    )
    snapshot(
      asterFuturesOverlapEdgeMapper.map(
        {
          stream: 'ethusdt@depth@0ms',
          data: {
            e: 'depthUpdate',
            E: 1573948821952,
            T: 1573948821948,
            s: 'ETHUSDT',
            U: 201,
            u: 201,
            pu: 200,
            b: [['10', '3']],
            a: []
          }
        },
        localTimestamp
      )
    )
    assert.deepEqual(
      asterFuturesOverlapEdgeMapper.map(
        {
          stream: 'ethusdt@depth@0ms',
          data: {
            e: 'depthUpdate',
            E: 1573948822052,
            T: 1573948822048,
            s: 'ETHUSDT',
            U: 202,
            u: 203,
            pu: 201,
            b: [['9', '2']],
            a: [['11', '0']]
          }
        },
        localTimestamp
      ),
      [
        {
          type: 'book_change',
          symbol: 'ETHUSDT',
          exchange: 'aster-futures',
          isSnapshot: false,
          bids: [{ price: 9, amount: 2 }],
          asks: [{ price: 11, amount: 0 }],
          timestamp: new Date(1573948822052),
          localTimestamp
        }
      ]
    )

    snapshot(
      asterFuturesMapper.map(
        {
          stream: 'btcusdt@depth@0ms',
          data: {
            e: 'depthUpdate',
            E: 1573948822952,
            T: 1573948822948,
            s: 'BTCUSDT',
            U: 687687947,
            u: 687687948,
            pu: 687687946,
            b: [['8493.78', '0']],
            a: []
          }
        },
        localTimestamp
      )
    )

    snapshot(
      asterFuturesMapper.map(
        {
          stream: 'btcusdt@markPrice@1s',
          data: {
            e: 'markPriceUpdate',
            E: 1597536008000,
            s: 'BTCUSDT',
            p: '11857.56000000',
            i: '11851.86949091',
            r: '0.00015640',
            T: 1597564800000
          }
        },
        localTimestamp
      )
    )

    snapshot(
      asterFuturesMapper.map(
        {
          stream: 'btcusdt@ticker',
          data: { e: '24hrTicker', E: 1568693103467, s: 'BTCUSDT', c: '10223.74' }
        },
        localTimestamp
      )
    )

    snapshot(
      asterFuturesMapper.map(
        {
          stream: 'btcusdt@forceOrder',
          data: {
            e: 'forceOrder',
            E: 1584059031426,
            o: {
              s: 'BTCUSDT',
              S: 'BUY',
              o: 'LIMIT',
              f: 'IOC',
              q: '0.014',
              p: '4793.91',
              ap: '4706.04',
              X: 'FILLED',
              l: '0.015',
              z: '0.014',
              T: 1584059031421
            }
          }
        },
        localTimestamp
      )
    )

    snapshot(
      asterFuturesMapper.map(
        {
          stream: 'btcusdt@bookTicker',
          data: {
            e: 'bookTicker',
            u: 185130926750,
            s: 'BTCUSDT',
            b: '33134.42',
            B: '0.170',
            a: '33139.39',
            A: '0.380',
            E: 1612137603571
          }
        },
        localTimestamp
      )
    )
  })

  test('ignore Aster futures open interest with zero time', () => {
    const localTimestamp = new Date('2026-09-11T09:03:06.069Z')
    const mapper = createMapper('aster-futures', localTimestamp)
    const messages = mapper.map(
      { stream: 'laptop@openInterest', generated: true, data: { symbol: 'LAPTOP', openInterest: '0', time: 0 } },
      localTimestamp
    )

    assert.deepEqual(messages, [])

    const validMessages = mapper.map(
      { stream: 'laptop@openInterest', generated: true, data: { symbol: 'LAPTOP', openInterest: '0', time: localTimestamp.valueOf() } },
      localTimestamp
    )
    assert.equal(validMessages.length, 1)
    assert.equal(validMessages[0].openInterest, 0)
    assert.deepEqual(validMessages[0].timestamp, localTimestamp)
  })

  test('reject Aster realtime depth updates without snapshot overlap', () => {
    const localTimestamp = new Date('2026-08-22T10:00:00.000Z')

    for (const exchange of ['aster', 'aster-futures'] as const) {
      const mapper = createMapper(exchange, new Date())

      mapper.map(
        {
          stream: 'btcusdt@depthSnapshot',
          generated: true,
          data: {
            lastUpdateId: 100,
            bids: [['99', '1']],
            asks: [['101', '1']]
          }
        },
        localTimestamp
      )

      assert.throws(
        () =>
          mapper.map(
            {
              stream: 'btcusdt@depth@0ms',
              data: {
                e: 'depthUpdate',
                E: 1787392800100,
                T: 1787392800099,
                s: 'BTCUSDT',
                U: 102,
                u: 102,
                pu: 101,
                b: [],
                a: []
              }
            },
            localTimestamp
          ),
        errorMessageIncludes('Book depth snapshot has no overlap with first update')
      )
    }
  })

  test('merge buffered depth changes into normalized snapshots', () => {
    const localTimestamp = new Date()

    for (const exchange of ['aster', 'aster-futures', 'binance', 'binance-futures'] as const) {
      const mapper = normalizeBookChanges(exchange, localTimestamp)
      const update = {
        stream: 'btcusdt@depth@0ms',
        data: {
          e: 'depthUpdate',
          E: 1787302843505,
          T: 1787302843450,
          s: 'BTCUSDT',
          U: 100,
          u: 101,
          pu: 99,
          b: [
            ['99', '0'],
            ['97', '3'],
            ['96', '0']
          ],
          a: [
            ['101', '4'],
            ['102', '0'],
            ['103', '5']
          ]
        }
      }

      assert.deepEqual(Array.from(mapper.map(update, localTimestamp) ?? []), [])
      assert.deepEqual(
        Array.from(
          mapper.map(
            {
              stream: 'btcusdt@depthSnapshot',
              generated: true,
              data: {
                lastUpdateId: 100,
                bids: [
                  ['99', '1'],
                  ['98', '2']
                ],
                asks: [
                  ['101', '1'],
                  ['102', '2']
                ]
              }
            },
            localTimestamp
          ) ?? []
        ),
        [
          {
            type: 'book_change',
            symbol: 'BTCUSDT',
            exchange,
            isSnapshot: true,
            bids: [
              { price: 98, amount: 2 },
              { price: 97, amount: 3 }
            ],
            asks: [
              { price: 101, amount: 4 },
              { price: 103, amount: 5 }
            ],
            timestamp: localTimestamp,
            localTimestamp
          }
        ]
      )
    }
  })

  test('map bitfinex derivatives book ticker messages with trailing null placeholder', () => {
    const bitfinexDerivativesMapper = createMapper('bitfinex-derivatives')
    const mappedMessages = bitfinexDerivativesMapper.map(
      [
        138325,
        [71800, 7.47322491, 71847, 6.16257014, 671, 0.00942826, 71840, 1393.02703679, 73198, 70493, null],
        1,
        1775779200139,
        'ticker',
        'BTCF0:USTF0'
      ],
      new Date('2026-04-10T00:00:00.152Z')
    )

    snapshot(mappedMessages)
  })

  test('map binance messages', () => {
    const messages = [
      {
        stream: 'bnbbtc@trade',
        data: {
          e: 'trade',
          E: 1554076800945,
          s: 'BNBBTC',
          t: 40756030,
          p: '0.00426990',
          q: '33.82000000',
          b: 133829535,
          a: 133829504,
          T: 1554076800940,
          m: false,
          M: true
        }
      },
      {
        stream: 'bnbbtc@trade',
        data: {
          e: 'trade',
          E: 1567296001038,
          s: 'BNBBTC',
          t: 60276726,
          p: '0.00219650',
          q: '6.48000000',
          b: 255533165,
          a: 255532831,
          T: 1567296001034,
          m: true,
          M: true
        }
      },
      {
        stream: 'btcusdt@bookTicker',
        data: { u: 1127645101, s: 'BTCUSDT', b: '8010.00000000', B: '0.14245900', a: '8012.15000000', A: '0.03120100' }
      },
      {
        stream: 'dogebnb@ticker',
        data: {
          e: '24hrTicker',
          E: 1569805259092,
          s: 'DOGEBNB',
          p: '0.00000291',
          P: '2.068',
          w: '0.00014188',
          x: '0.00014069',
          c: '0.00014360',
          Q: '51135.00000000',
          b: '0.00014365',
          B: '7080.00000000',
          a: '0.00014498',
          A: '275033.00000000',
          o: '0.00014069',
          h: '0.00014550',
          l: '0.00013851',
          v: '20014582.00000000',
          q: '2839.62578157',
          O: 1569718859088,
          C: 1569805259088,
          F: 64171,
          L: 64684,
          n: 514
        }
      },

      {
        stream: 'btcusdc@depthSnapshot',
        generated: true,
        data: {
          lastUpdateId: 16084251,
          bids: [
            ['4091.92000000', '0.00976500'],
            ['4089.09000000', '0.76393100']
          ],
          asks: [
            ['4095.99000000', '2.31652000'],
            ['4096.00000000', '1.42541900']
          ]
        }
      },
      {
        stream: 'btcusdc@depth',
        data: {
          e: 'depthUpdate',
          E: 1554076801699,
          s: 'BTCUSDC',
          U: 16084252,
          u: 16084253,
          b: [['4084.88000000', '0.00000000']],
          a: [['4111.84000000', '0.00000000']]
        }
      },

      {
        stream: 'gntbtc@depth',
        data: {
          e: 'depthUpdate',
          E: 1554076807698,
          s: 'GNTBTC',
          U: 41603407,
          u: 41603413,
          b: [
            ['0.00002246', '1215.00000000'],
            ['0.00002245', '2673.00000000'],
            ['0.00002244', '390.00000000'],
            ['0.00002239', '2126.00000000']
          ],
          a: [
            ['0.00002267', '0.00000000'],
            ['0.00002269', '7840.00000000']
          ]
        }
      },
      {
        stream: 'gntbtc@depth',
        data: {
          e: 'depthUpdate',
          E: 1554076808698,
          s: 'GNTBTC',
          U: 41603414,
          u: 41603418,
          b: [
            ['0.00002248', '114.00000000'],
            ['0.00002246', '375.00000000']
          ],
          a: [['0.00002253', '3945.00000000']]
        }
      },
      {
        stream: 'gntbtc@depthSnapshot',
        generated: true,
        data: {
          lastUpdateId: 41603417,
          bids: [
            ['0.00002248', '114.00000000'],
            ['0.00002246', '370.00000000'],
            ['0.00002245', '2673.00000000'],
            ['0.00002244', '390.00000000'],
            ['0.00002243', '3425.00000000']
          ],
          asks: [
            ['0.00002253', '3945.00000000'],
            ['0.00002256', '50641.00000000'],
            ['0.00002258', '1777.00000000']
          ]
        }
      },
      {
        stream: 'gntbtc@depth',
        data: {
          e: 'depthUpdate',
          E: 1554076809699,
          s: 'GNTBTC',
          U: 41603417,
          u: 41603419,
          b: [],
          a: [
            ['0.00002257', '0.00000000'],
            ['0.00002262', '6080.00000000']
          ]
        }
      }
    ]

    const binanceMapper = createMapper('binance', new Date())
    for (const message of messages) {
      const mappedMessages = binanceMapper.map(message, new Date('2019-09-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map binance dex messages', () => {
    const messages = [
      {
        stream: 'depthSnapshot',
        generated: true,
        data: {
          symbol: 'BLINK-9C6_BNB',
          bids: [['0.00003212', '7000.00000000']],
          asks: [['0.00005325', '29900.00000000']],
          height: 16926984
        }
      },
      {
        stream: 'marketDiff',
        data: {
          e: 'depthUpdate',
          E: 1561939201,
          s: 'BLINK-9C6_BNB',
          b: [
            ['0.00000400', '0.00000000'],
            ['0.00000005', '350000.00000000']
          ],
          a: [['0.00005253', '0.00000000']]
        }
      },
      {
        stream: 'trades',
        data: [
          {
            e: 'trade',
            E: 16927042,
            s: 'PHB-2DF_BNB',
            t: '16927042-0',
            p: '0.00042701',
            q: '2070.00000000',
            b: '31363F61C6A1E3D956435BEC81363B8903BD9B8D-41617',
            a: '3B086ADDF228A40CDB976807ACA62679608B22A1-336',
            T: 1561939222635379202,
            sa: 'bnb18vyx4h0j9zjqekuhdqr6ef3x09sgkg4py604hr',
            ba: 'bnb1xymr7cwx583aj4jrt0kgzd3m3ypmmxud5ldpfg'
          },
          {
            e: 'trade',
            E: 16927042,
            s: 'PHB-2DF_BNB',
            t: '16927042-1',
            p: '0.00042701',
            q: '2930.00000000',
            b: 'A9D1434FE2C1082A52FF68E6D04E292E8CB54B2A-150',
            a: '3B086ADDF228A40CDB976807ACA62679608B22A1-336',
            T: 1561939222635379202,
            sa: 'bnb18vyx4h0j9zjqekuhdqr6ef3x09sgkg4py604hr',
            ba: 'bnb148g5xnlzcyyz55hldrndqn3f96xt2je24ctzc8'
          }
        ]
      },
      {
        stream: 'ticker',
        data: {
          e: '24hrTicker',
          E: 1561939223,
          s: 'RAVEN-F66_BNB',
          p: '-0.00000073',
          P: '-0.00860000',
          w: '0.00008289',
          x: '0.00008362',
          c: '0.00008398',
          Q: '9200.00000000',
          b: '0.00008379',
          B: '394500.00000000',
          a: '0.00008414',
          A: '646900.00000000',
          o: '0.00008471',
          h: '0.00008590',
          l: '0.00008114',
          v: '27305600.00000000',
          q: '2263.48604700',
          O: 1561852822969,
          C: 1561939222969,
          F: '16691022-0',
          L: '16916084-0',
          n: 276
        }
      },
      {
        stream: 'ticker',
        data: {
          e: '24hrTicker',
          E: 1633913580,
          s: 'ARN-71B_BNB',
          p: '0.00000438',
          P: '0.03990000',
          w: '0.00010380',
          x: '0.00011399',
          c: '0.00011399',
          Q: '50.00000000',
          b: '0.00010500',
          B: '200.00000000',
          a: '0.00011100',
          A: '2110.00000000',
          o: '0.00010961',
          h: '0.00011399',
          l: '0.00009701',
          v: '95530.00000000',
          q: '9.91591940',
          O: 1633827179000,
          C: 1633913579000,
          F: '194931754-0',
          L: '195141197-1',
          n: 121
        }
      }
    ]

    const binanceDexMapper = createMapper('binance-dex')
    for (const message of messages) {
      const mappedMessages = binanceDexMapper.map(message, new Date('2019-09-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map binance futures messages', () => {
    const messages = [
      {
        stream: 'btcusdt@aggTrade',
        data: { e: 'aggTrade', E: 1568693103463, s: 'BTCUSDT', p: '10223.74', q: '0.236', f: 181349, l: 181349, T: 1568693103463, m: false }
      },

      {
        stream: 'btcusdt@ticker',
        data: {
          e: '24hrTicker',
          E: 1568693103467,
          s: 'BTCUSDT',
          p: '-88.17',
          P: '-0.855',
          w: '10223.98',
          c: '10223.74',
          Q: '2.097',
          o: '10311.91',
          h: '10329.38',
          l: '10080.70',
          v: '20248.900',
          q: '207024349.13',
          O: 1568606704662,
          C: 1568693103463,
          F: 148927,
          L: 181349,
          n: 32423
        }
      },
      {
        stream: 'btcusdt@markPrice',
        data: { e: 'markPriceUpdate', E: 1569888003001, s: 'BTCUSDT', p: '8291.34697815', r: '0.00010000', T: 1569916800000 }
      },
      {
        stream: 'btcusdt@ticker',
        data: {
          e: '24hrTicker',
          E: 1568693103467,
          s: 'BTCUSDT',
          p: '-88.17',
          P: '-0.855',
          w: '10223.98',
          c: '10223.74',
          Q: '2.097',
          o: '10311.91',
          h: '10329.38',
          l: '10080.70',
          v: '20248.900',
          q: '207024349.13',
          O: 1568606704662,
          C: 1568693103463,
          F: 148927,
          L: 181349,
          n: 32423
        }
      },
      {
        stream: 'btcusdt@trade',
        data: { e: 'trade', E: 1574381164089, T: 1574381164086, s: 'BTCUSDT', t: 10934580, p: '7627.60', q: '0.044', m: false }
      },

      {
        stream: 'btcusdt@depth@100ms',
        data: {
          e: 'depthUpdate',
          E: 1573948821952,
          T: 1573948821948,
          s: 'BTCUSDT',
          U: 687687944,
          u: 687687946,
          pu: 687687946,
          b: [['8493.78', '0.162']],
          a: [['4096.00000000', '2.42541900']]
        }
      },
      {
        stream: 'btcusdt@depthSnapshot',
        generated: true,
        data: {
          lastUpdateId: 687687945,
          bids: [['8488.36', '1.501']],
          asks: [
            ['4095.99000000', '2.31652000'],
            ['4096.00000000', '1.42541900']
          ]
        }
      },
      {
        stream: 'btcusdt@depth@100ms',
        data: {
          e: 'depthUpdate',
          E: 1573948821952,
          T: 1573948821948,
          s: 'BTCUSDT',
          U: 687687944,
          u: 687687946,
          pu: 687690832,
          b: [['8493.78', '0.162']],
          a: []
        }
      },
      { stream: 'btcusdt@openInterest', generated: true, data: { symbol: 'BTCUSDT', openInterest: '26286.181' } },
      {
        stream: 'btcusdt@markPrice@1s',
        data: {
          e: 'markPriceUpdate',
          E: 1597536008000,
          s: 'BTCUSDT',
          p: '11857.56000000',
          i: '11851.86949091',
          r: '0.00015640',
          T: 1597564800000
        }
      },
      {
        stream: 'ethusdt@trade',
        data: {
          e: 'trade',
          E: 1596034530241,
          T: 1596034530235,
          s: 'ETHUSDT',
          t: 73701056,
          p: '2366.55',
          q: '0.070',
          X: 'INSURANCE_FUND',
          m: true
        }
      },
      {
        stream: 'btcusdt@trade',
        data: {
          e: 'trade',
          E: 1596240000596,
          T: 1596240000519,
          s: 'BTCUSDT',
          t: 173525189,
          p: '11343.67',
          q: '0.467',
          X: 'MARKET',
          m: true
        }
      },
      {
        stream: 'btcusdt@forceOrder',
        data: {
          e: 'forceOrder',
          E: 1584059031426,
          o: {
            s: 'BTCUSDT',
            S: 'BUY',
            o: 'LIMIT',
            f: 'IOC',
            q: '0.014',
            p: '4793.91',
            ap: '4706.04',
            X: 'FILLED',
            l: '0.015',
            z: '0.014',
            T: 1584059031421
          }
        }
      },
      {
        stream: 'btcbusd_210129@markPrice@1s',
        data: {
          e: 'markPriceUpdate',
          E: 1609830121004,
          s: 'BTCBUSD_210129',
          p: '31799.27730000',
          P: '31235.82439517',
          i: '31307.03400000',
          r: '0.00000000',
          T: 0
        }
      },
      {
        stream: 'btcusdt@bookTicker',
        data: {
          e: 'bookTicker',
          u: 185130926750,
          s: 'BTCUSDT',
          b: '33134.42',
          B: '0.170',
          a: '33139.39',
          A: '0.380',
          T: 1612137603568,
          E: 1612137603571
        }
      },
      {
        stream: 'ethusdt@forceOrder',
        data: {
          e: 'forceOrder',
          E: 1579046456105,
          o: {
            s: 'ETHUSDT',
            S: 'SELL',
            o: 'LIMIT',
            f: 'IOC',
            q: '222.166',
            p: '161.97',
            ap: '163.67',
            X: 'EXPIRED',
            l: '0.000',
            z: '56.364',
            T: 1579046456090
          }
        }
      }
    ]

    const binanceFuturesMapper = createMapper('binance-futures', new Date())
    for (const message of messages) {
      const mappedMessages = binanceFuturesMapper.map(message, new Date('2019-09-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map binance futures update that directly continues the snapshot', () => {
    const localTimestamp = new Date()
    const mapper = createMapper('binance-futures', localTimestamp)

    assert.deepStrictEqual(
      mapper.map(
        {
          stream: 'btcusdt@depth@100ms',
          data: {
            e: 'depthUpdate',
            E: 1787227200100,
            T: 1787227200099,
            s: 'BTCUSDT',
            U: 150,
            u: 160,
            pu: 100,
            b: [['100', '2']],
            a: []
          }
        },
        localTimestamp
      ),
      []
    )

    assert.deepStrictEqual(
      mapper.map(
        {
          stream: 'btcusdt@depthSnapshot',
          generated: true,
          data: {
            lastUpdateId: 100,
            bids: [['99', '1']],
            asks: [['101', '1']]
          }
        },
        localTimestamp
      ),
      [
        {
          type: 'book_change',
          symbol: 'BTCUSDT',
          exchange: 'binance-futures',
          isSnapshot: true,
          bids: [
            { price: 99, amount: 1 },
            { price: 100, amount: 2 }
          ],
          asks: [{ price: 101, amount: 1 }],
          timestamp: localTimestamp,
          localTimestamp
        }
      ]
    )
  })

  test('map binance delivery messages', () => {
    const messages = [
      { id: 1000, result: null },
      {
        stream: 'btcusd_200925@depthSnapshot',
        generated: true,
        data: {
          lastUpdateId: 37471290,
          E: 1592265600231,
          T: 1592265600229,
          symbol: 'BTCUSD_200925',
          pair: 'BTCUSD',
          bids: [['9504.8', '181']],
          asks: [['99999.0', '4090']]
        }
      },
      {
        stream: 'btcusd_200925@depth@0ms',
        data: {
          e: 'depthUpdate',
          E: 1592265600422,
          T: 1592265600420,
          s: 'BTCUSD_200925',
          ps: 'BTCUSD',
          U: 37471290,
          u: 37471292,
          pu: 37471291,
          b: [['9498.9', '13']],
          a: []
        }
      },
      {
        stream: 'btcusd_200925@markPrice@1s',
        data: { e: 'markPriceUpdate', E: 1592265602000, s: 'BTCUSD_200925', p: '9501.15723333', P: '9429.39675000' }
      },
      { stream: 'btcusd@indexPrice@1s', data: { e: 'indexPriceUpdate', E: 1592265601001, i: 'BTCUSD', p: '9429.39675000' } },
      {
        stream: 'btcusd_200925@depth@0ms',
        data: {
          e: 'depthUpdate',
          E: 1592265602212,
          T: 1592265602210,
          s: 'BTCUSD_200925',
          ps: 'BTCUSD',
          U: 37471322,
          u: 37471322,
          pu: 37471321,
          b: [['9504.8', '181']],
          a: []
        }
      },
      {
        stream: 'btcusd_200925@ticker',
        data: {
          e: '24hrTicker',
          E: 1592265616654,
          s: 'BTCUSD_200925',
          ps: 'BTCUSD',
          p: '72.9',
          P: '0.773',
          w: '9271.96027324',
          c: '9504.9',
          Q: '1',
          o: '9432.0',
          h: '9769.5',
          l: '8621.4',
          v: '1967607',
          q: '21221.04648872',
          O: 1592179200000,
          C: 1592265616653,
          F: 100191,
          L: 173906,
          n: 73715
        }
      },
      {
        stream: 'btcusd_200925@openInterest',
        generated: true,
        data: { symbol: 'BTCUSD_200925', pair: 'BTCUSD', openInterest: '15279', contractType: 'CURRENT_QUARTER', time: 1592265372706 }
      },
      {
        stream: 'btcusd_200925@trade',
        data: { e: 'trade', E: 1592265616654, T: 1592265616653, s: 'BTCUSD_200925', t: 173906, p: '9504.9', q: '1', X: 'MARKET', m: false }
      },
      {
        stream: 'btcusd_200925@forceOrder',
        data: {
          e: 'forceOrder',
          E: 1594622954023,
          o: {
            s: 'BTCUSD_200925',
            ps: 'BTCUSD',
            S: 'SELL',
            o: 'LIMIT',
            f: 'IOC',
            q: '3',
            p: '9314.5',
            ap: '9352.7',
            X: 'FILLED',
            l: '3',
            z: '3',
            T: 1594622954021
          }
        }
      },
      {
        stream: 'etcusdt@trade',
        data: { e: 'trade', E: 1618716867643, T: 1618716867639, s: 'ETCUSDT', t: 84242137, p: '852.722', q: '0.05', X: 'ADL', m: true }
      },
      {
        stream: 'bnbusd_perp@bookTicker',
        data: {
          u: 129067660302,
          e: 'bookTicker',
          s: 'BNBUSD_PERP',
          ps: 'BNBUSD',
          b: '353.401',
          B: '271',
          a: '353.477',
          A: '6',
          T: 1622505600000,
          E: 1622505600005
        }
      }
    ]

    const binanceDelivery = createMapper('binance-delivery', new Date())
    for (const message of messages) {
      const mappedMessages = binanceDelivery.map(message, new Date('2019-09-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map ftx us messages', () => {
    const messages = [
      { type: 'subscribed', channel: 'trades', market: 'USDT/USD' },
      {
        channel: 'orderbook',
        market: 'ETH/USD',
        type: 'partial',
        data: {
          time: 1592265601.2727785,
          checksum: 1225528673,
          bids: [[231.08, 2.456]],
          asks: [[231.09, 2.393]],
          action: 'partial'
        }
      },
      {
        channel: 'orderbook',
        market: 'ETH/USD',
        type: 'update',
        data: { time: 1592265602.3259132, checksum: 1225528673, bids: [], asks: [], action: 'update' }
      },
      {
        channel: 'orderbook',
        market: 'BTC/USD',
        type: 'update',
        data: { time: 1592271542.2219546, checksum: 1296823591, bids: [[9398.5, 3.4959]], asks: [[9400.0, 3.1373]], action: 'update' }
      },
      {
        channel: 'trades',
        market: 'BTC/USD',
        type: 'update',
        data: [{ id: 1711, price: 9469.0, size: 0.031, side: 'sell', liquidation: false, time: '2020-06-17T06:31:19.399582+00:00' }]
      }
    ]

    const ftxUSMapper = createMapper('ftx-us', new Date())
    for (const message of messages) {
      const mappedMessages = ftxUSMapper.map(message, new Date('2019-09-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map delta messages', () => {
    const messages = [
      {
        type: 'subscriptions',
        channels: [
          {
            name: 'ticker',
            symbols: ['BTCUSD']
          }
        ]
      },
      {
        low: 9388,
        high: 9585.5,
        open: 9433.5,
        close: 9522,
        volume: 7101726,
        symbol: 'BTCUSD',
        timestamp: 1592351998339000,
        product_id: 27,
        type: 'ticker'
      },
      {
        buy: [{ limit_price: '9522.0', size: 449313 }],
        last_sequence_no: 1592351999728324,
        product_id: 27,
        sell: [{ limit_price: '9522.5', size: 11100 }],
        symbol: 'BTCUSD',
        timestamp: 1592351999719000,
        type: 'l2_orderbook'
      },
      {
        annualized_basis: '-0.109500000000000000',
        price: '9524.170821',
        price_band: { lower_limit: '9286.281029025000000000000000', upper_limit: '9762.500568975000000000000000' },
        product_id: 139,
        symbol: 'MARK:BTCUSDT',
        timestamp: 1592351997873000,
        type: 'mark_price'
      },
      {
        funding_rate: '-0.01000000000000000000000000000',
        product_id: 139,
        symbol: 'BTCUSDT',
        timestamp: 1592351997873000,
        type: 'funding_rate'
      },
      {
        buyer_role: 'maker',
        price: '9522.0',
        product_id: 27,
        seller_role: 'taker',
        size: 4662,
        symbol: 'BTCUSDT',
        timestamp: 1592352002423123,
        type: 'recent_trade'
      },
      {
        buy: [{ limit_price: '85.0', size: 1 }],
        sell: [{ limit_price: '12536.5', size: 8 }],
        last_sequence_no: 96542791,
        product_id: 27,
        type: 'l2_orderbook',
        symbol: 'BTCUSD'
      },
      {
        funding_rate: '0.08354928018352788781686920000',
        product_id: 37,
        symbol: 'XTZBTC',
        timestamp: 1593561648381531,
        type: 'funding_rate'
      },
      {
        funding_rate: 0.010000000000000002,
        funding_rate_8h: 0.010000000000000002,
        next_funding_realization: 1595404800000000,
        predicted_funding_rate: 0.01,
        predicted_funding_rate_8h: 0.01,
        product_id: 65,
        symbol: 'LINKUSDT',
        timestamp: 1595376026629157,
        type: 'funding_rate'
      },
      {
        funding_rate_8h: 10.95,
        next_funding_realization: 1594396800000000,
        predicted_funding_rate_8h: 0.01,
        product_id: 277,
        symbol: 'ETHBTC',
        timestamp: 1594396559970784,
        type: 'funding_rate'
      }
    ]

    const v2Messages = [
      {
        buyer_role: 'maker',
        price: '9522.0',
        product_id: 27,
        seller_role: 'taker',
        size: 4662,
        symbol: 'BTCUSDT',
        timestamp: 1592352002423123,
        type: 'recent_trade'
      },
      {
        buyer_role: 'maker',
        price: '50.34',
        product_id: 188,
        seller_role: 'taker',
        size: 46,
        symbol: 'LTCUSDT',
        timestamp: 1602585251855645,
        type: 'all_trades'
      },
      {
        close: 11540.5,
        high: 11717.5,
        low: 11225,
        mark_price: '11537.538898',
        open: 11332.5,
        product_id: 27,
        size: 5748794,
        spot_price: '11537.623333333331',
        symbol: 'BTCUSD',
        timestamp: 1602585247446827,
        turnover: 499.8070683500003,
        turnover_symbol: 'BTC',
        turnover_usd: 5748598.978422551,
        type: 'v2/ticker',
        volume: 5748794
      },
      {
        funding_rate: 0.01,
        funding_rate_8h: 0.01,
        next_funding_realization: 1602604800000000,
        predicted_funding_rate: 0.010000000000000002,
        predicted_funding_rate_8h: 0.010000000000000002,
        product_id: 27,
        symbol: 'BTCUSD',
        timestamp: 1602585247941647,
        type: 'funding_rate'
      },
      {
        annualized_basis: '-0.0964916589141385196387753250',
        price: '11536.746127',
        price_band: { lower_limit: '11248.25543107500000000000000', upper_limit: '11825.08904292500000000000000' },
        product_id: 27,
        symbol: 'MARK:BTCUSD',
        timestamp: 1602585252946976,
        type: 'mark_price'
      },
      {
        buy: [{ limit_price: '344.191', size: '1.000000000000000000' }],
        last_sequence_no: 1616950810982556,
        last_updated_at: 1616950805954000,
        product_id: 1063,
        sell: [{ limit_price: '344.327', size: '1.000000000000000000' }],
        symbol: 'AAVEUSDT',
        timestamp: 1616950810982556,
        type: 'l2_orderbook'
      },
      {
        buyer_role: 'taker',
        price: '0.20000',
        product_id: 5160,
        seller_role: 'taker',
        size: '215.45',
        symbol: 'DETO_USDT',
        timestamp: 1617199499982823,
        type: 'all_trades'
      }
    ]

    const newOrderBookMessages = [
      {
        action: 'snapshot',
        asks: [['89.60', '1164']],
        bids: [
          ['87.00', '900'],
          ['86.55', '3500']
        ],
        cs: 220729409,
        sequence_no: 3660223,
        symbol: 'C-ETH-1900-280423',
        timestamp: 1680307203021223,
        type: 'l2_updates'
      },
      {
        action: 'update',
        asks: [['704.80', '1836']],
        bids: [['668.30', '0']],
        cs: 2728204214,
        sequence_no: 3660224,
        symbol: 'C-ETH-1900-280423',
        timestamp: 1680307203771239,
        type: 'l2_updates'
      },
      {
        ask_qty: '1950',
        best_ask: '4964.5',
        best_bid: '4802',
        bid_qty: '4356',
        last_sequence_no: 1680307203966299,
        last_updated_at: 1680307203784000,
        product_id: 103877,
        symbol: 'P-BTC-33000-210423',
        timestamp: 1680307203966299,
        type: 'l1_orderbook'
      },
      {
        action: 'snapshot',
        asks: [
          ['805.0', '3894'],
          ['809.0', '4697'],
          ['819.0', '7091'],
          ['841.0', '10706'],
          ['877.0', '10022'],
          ['913.0', '6143'],
          ['948.0', '7047'],
          ['994.0', '8084'],
          ['1055.0', '9274'],
          ['1135.0', '10639']
        ],
        bids: [
          ['772.0', '6490'],
          ['767.0', '7828'],
          ['757.0', '11819'],
          ['736.0', '17844'],
          ['699.0', '16703'],
          ['663.0', '10238'],
          ['628.0', '11745'],
          ['582.0', '13473'],
          ['521.0', '15457'],
          ['441.0', '17732'],
          ['0.1', '15000']
        ],
        cs: 882652872,
        sequence_no: 211607,
        symbol: 'C-BTC-27700-010423',
        timestamp: 1680307999563,
        type: 'l2_updates'
      }
    ]

    let deltaMapper = createMapper('delta', new Date('2020-10-13T00:00:01.2750543Z'))
    for (const message of messages) {
      const mappedMessages = deltaMapper.map(message, new Date('2019-09-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }

    deltaMapper = createMapper('delta', new Date('2020-10-14T00:00:01.2750543Z'))

    for (const message of v2Messages) {
      const mappedMessages = deltaMapper.map(message, new Date('2020-10-14T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }

    deltaMapper = createMapper('delta', new Date('2023-04-01T00:00:00.000Z'))

    for (const message of newOrderBookMessages) {
      const mappedMessages = deltaMapper.map(message, new Date('2023-04-01T00:00:00.000Z'))
      snapshot(mappedMessages)
    }

    // BSVUSD_USDT is a 2020 USDT-settled perpetual, not a spot pair, so its funding still maps.
    deltaMapper = createMapper('delta', new Date('2020-06-15T12:00:00.000Z'))
    snapshot(
      deltaMapper.map(
        {
          funding_rate: '-0.1198739495706981337898269400',
          product_id: 60,
          symbol: 'BSVUSD_USDT',
          timestamp: 1592222404141389,
          type: 'funding_rate'
        },
        new Date('2020-06-15T12:00:04.2026821Z')
      )
    )

    // Since 2025-10-22 08:18:12 UTC predicted_funding_rate repeats funding_rate.
    deltaMapper = createMapper('delta', new Date('2025-10-22T08:17:00.000Z'))
    snapshot(
      deltaMapper.map(
        {
          funding_interval: 28800,
          funding_rate: 0.00302199,
          funding_rate_8h: 0.00302199,
          next_funding_realization: 1761148800000000,
          predicted_funding_rate: 0.009317457647058824,
          predicted_funding_rate_8h: 0.009317457647058824,
          product_id: 139,
          symbol: 'BTCUSDT',
          timestamp: 1761121073710394,
          type: 'funding_rate'
        },
        new Date('2025-10-22T08:17:53.8208356Z')
      )
    )

    deltaMapper = createMapper('delta', new Date('2025-10-22T08:20:00.000Z'))
    snapshot(
      deltaMapper.map(
        {
          funding_interval: 28800,
          funding_rate: 0.0032694557112970743,
          funding_rate_8h: 0.0032694557112970743,
          next_funding_realization: 1761148800000000,
          predicted_funding_rate: 0.0032694557112970743,
          predicted_funding_rate_8h: 0.0032694557112970743,
          product_id: 139,
          symbol: 'BTCUSDT',
          timestamp: 1761121254457482,
          type: 'funding_rate'
        },
        new Date('2025-10-22T08:20:54.5684757Z')
      )
    )
  })

  test('map delta messages recorded from the new API', () => {
    // Recorded on 2026-12-22; book levels trimmed. A book update without an earlier snapshot is not mapped.
    const messages = [
      {
        p: '0.195',
        r: 't',
        s: 3.0,
        sy: 'B-P-BTC-45400-2212261230',
        t: 1797942004102870,
        ts: 1797942004502372,
        type: 'trades'
      },
      {
        a: [
          ['45373.0', '86'],
          ['45373.5', '110']
        ],
        action: 'update',
        b: [
          ['45361.5', '6672'],
          ['45361.0', '0']
        ],
        cs: 1141763108,
        seq: 3111781,
        sy: 'BTCUSDT',
        ts: 1797941760060994,
        type: 'ob_updates'
      },
      {
        a: [
          ['45549.5', '833'],
          ['45550.0', '1066']
        ],
        action: 'snapshot',
        b: [
          ['45549.0', '219'],
          ['45548.5', '280']
        ],
        cs: 2324599939,
        seq: 3095568,
        sy: 'BTCUSDT',
        ts: 1797937098879124,
        type: 'ob_updates'
      },
      {
        a: [],
        action: 'update',
        b: [
          ['45549.0', '195'],
          ['45548.5', '249']
        ],
        cs: 1723326891,
        seq: 3095569,
        sy: 'BTCUSDT',
        ts: 1797937098979933,
        type: 'ob_updates'
      },
      {
        ap: '45373.0',
        as: '86',
        bp: '45372.5',
        bs: '441',
        lts: 1797941760060994,
        sy: 'BTCUSDT',
        ts: 1797941760095453,
        type: 'ob_l1'
      },
      {
        d: [
          {
            g: [null, null, null, null, null],
            i: 139,
            m: '45367.23409843',
            m24hc: '0.7924',
            ohlc: [45004.0, 45849.5, 44444.0, 45366.5],
            oi: ['12799', '502373.2000'],
            pb: ['43096.96416085', '47633.48670409'],
            q: ['45369.5', '251', '45369', '441', null],
            qiv: [null, null, '-0.46634549'],
            s: 'BTCUSDT',
            to: [3963674.2574999984, 3963674.2574999984]
          }
        ],
        sp: '45386.7',
        sy: 'BTCUSDT',
        ts: 1797941760119922,
        type: 'ticker'
      },
      {
        d: [
          {
            g: ['0.14790575', '0.00009745', '0.53524391', '-91.58746189', '9.48682929'],
            i: 482176,
            m: '176.65607745',
            m24hc: '-47.5010',
            ohlc: [null, null, null, null],
            oi: ['0', '0.0000'],
            pb: ['2.37180984', '910.24488532'],
            q: ['191.7', '350', '159', '3286', null],
            qiv: ['0.59253908', '0.55792921', '0.57705538'],
            s: 'C-BTC-48000-251226',
            to: [null, null]
          }
        ],
        sp: '45386.7',
        sy: 'C-BTC-48000-251226',
        ts: 1797941760121347,
        type: 'ticker'
      },
      {
        d: [
          {
            g: [null, null, null, null, null],
            i: 8411,
            m: '3200',
            m24hc: '0.0000',
            ohlc: [null, null, null, null],
            oi: ['0', '0.0000'],
            pb: [null, null],
            q: [null, null, null, null, null],
            qiv: [null, null, null],
            s: 'ETH_USDT',
            to: [null, null]
          }
        ],
        sp: '1471.71',
        sy: 'ETH_USDT',
        ts: 1797941760121347,
        type: 'ticker'
      },
      {
        fi: 28800,
        fr: 0.010000000000000002,
        nfr: 1797955200000000,
        sy: 'BTCUSDT',
        ts: 1797941777312968,
        type: 'funding_rate'
      },
      {
        p: '45375.72333896',
        sy: 'MARK:BTCUSDT',
        ts: 1797941760353386,
        type: 'mark_price'
      }
    ]
    const mapper = createMapper('delta', new Date('2026-12-22T12:16:00.000Z'))
    for (const message of messages) snapshot(mapper.map(message, new Date('2026-12-22T12:16:00.0647495Z')))
  })

  test('map cryptofacilities messages', () => {
    const messages = [
      { feed: 'book', product_id: 'FI_LTCUSD_190426', side: 'sell', seq: 2139287, price: 60.58, qty: 0.0 },
      {
        feed: 'ticker',
        product_id: 'FI_LTCUSD_190628',
        bid: 60.57,
        ask: 60.62,
        bid_size: 10000.0,
        ask_size: 150.0,
        volume: 66428.0,
        dtm: 88,
        leverage: '50x',
        index: 60.31,
        premium: 0.5,
        last: 60.69,
        time: 1554076800684,
        change: 0.4,
        suspended: false,
        tag: 'quarter',
        pair: 'LTC:USD',
        openInterest: 1692330.0,
        markPrice: 60.61,
        maturityTime: 1561734000000
      },
      {
        feed: 'ticker',
        product_id: 'PI_LTCUSD',
        bid: 60.35,
        ask: 60.38,
        bid_size: 10000.0,
        ask_size: 20000.0,
        volume: 182179.0,
        dtm: -17987,
        leverage: '50x',
        index: 60.31,
        premium: 0.1,
        last: 60.35,
        time: 1554076800695,
        change: 0.1,
        funding_rate: 1.739491032443e-6,
        funding_rate_prediction: 1.739491032443e-6,
        suspended: false,
        tag: 'perpetual',
        pair: 'LTC:USD',
        openInterest: 631360.0,
        markPrice: 60.38,
        maturityTime: 0,
        relative_funding_rate: 1.04908704166667e-4,
        relative_funding_rate_prediction: 1.04908704166667e-4,
        next_funding_rate_time: 1554091200000
      },
      { feed: 'trade', product_id: 'FI_XBTUSD_190426', side: 'buy', type: 'fill', seq: 5271, time: 1554076802518, qty: 3.0, price: 4088.5 },
      {
        feed: 'trade',
        product_id: 'FI_XBTUSD_190927',
        uid: '06842286-3a57-412c-8cb5-b61db36903d3',
        side: 'sell',
        type: 'fill',
        seq: 374,
        time: 1567296042739,
        qty: 166.0,
        price: 9680.0
      },
      {
        feed: 'ticker',
        product_id: 'PI_LTCUSD',
        bid: 64.27,
        ask: 64.28,
        bid_size: 2996.0,
        ask_size: 7.0,
        volume: 1062907.0,
        dtm: -18140,
        leverage: '50x',
        index: 64.33,
        premium: -0.1,
        last: 64.34,
        time: 1567296052217,
        change: 0.6570713391739647,
        funding_rate: -8.92730506785e-7,
        funding_rate_prediction: -1.509794776119e-6,
        suspended: false,
        tag: 'perpetual',
        pair: 'LTC:USD',
        openInterest: 2074134.0,
        markPrice: 64.295,
        maturityTime: 0,
        relative_funding_rate: -5.7456135416667e-5,
        relative_funding_rate_prediction: -9.711e-5,
        next_funding_rate_time: 1567310400000
      },
      {
        feed: 'book_snapshot',
        product_id: 'PI_LTCUSD',
        timestamp: 1567296000518,
        seq: 360370,
        bids: [
          { price: 64.27, qty: 2978.0 },
          { price: 64.26, qty: 5000.0 }
        ],
        asks: [
          { price: 64.28, qty: 1.0 },
          { price: 64.31, qty: 9216.0 }
        ],
        tickSize: null
      },
      { feed: 'book', product_id: 'PI_LTCUSD', side: 'sell', seq: 361428, price: 64.41, qty: 14912.0, timestamp: 1567296042122 },
      { feed: 'book', product_id: 'PI_LTCUSD', side: 'buy', seq: 361432, price: 64.24, qty: 0.0, timestamp: 1567296042131 },
      {
        feed: 'trade',
        product_id: 'PI_XRPUSD',
        uid: '3ee209b8-bc9f-4ed5-965b-8c6208b26411',
        side: 'sell',
        type: 'liquidation',
        seq: 41799,
        time: 1593561965283,
        qty: 12000,
        price: 0.1736
      },
      {
        feed: 'trade',
        product_id: 'PI_ETHUSD',
        uid: 'e7f3a144-5c04-4ed6-999e-5922cd0b6160',
        side: 'buy',
        type: 'liquidation',
        seq: 253796,
        time: 1593620853613,
        qty: 250,
        price: 231.6
      },

      {
        feed: 'ticker',
        product_id: 'FI_ETHUSD_190426',
        bid: 141.4,
        ask: 141.5,
        bid_size: 10000.0,
        ask_size: 5873.0,
        volume: 287575.0,
        dtm: 25,
        leverage: '50x',
        index: 141.16,
        premium: 0.2,
        last: 141.8,
        time: 1554076798897,
        change: 0.6,
        suspended: false,
        tag: 'month',
        pair: 'ETH:USD',
        openInterest: 393129.0,
        markPrice: 141.45,
        maturityTime: 1556290800000
      },
      {
        time: 1617235200598,
        feed: 'ticker',
        product_id: 'PI_LTCUSD',
        bid: 196.89,
        ask: 197.21,
        bid_size: 2875.0,
        ask_size: 839.0,
        volume: 4304857.0,
        dtm: 0,
        leverage: '50x',
        index: 196.82,
        premium: 0.1,
        last: 196.85,
        change: 0.5054630858776665,
        funding_rate: 7.94427729016e-7,
        funding_rate_prediction: 7.94427729016e-7,
        suspended: false,
        tag: 'perpetual',
        pair: 'LTC:USD',
        openInterest: 2239386.0,
        markPrice: 197.05,
        maturityTime: 0,
        relative_funding_rate: 0.000156359265625,
        relative_funding_rate_prediction: 0.000156359265625,
        next_funding_rate_time: 1617249600000
      },
      {
        time: 1683116402169,
        product_id: 'PF_SUIUSD',
        funding_rate: 0.0,
        funding_rate_prediction: 0.0,
        relative_funding_rate: 0.0,
        relative_funding_rate_prediction: 0.0,
        next_funding_rate_time: 0,
        feed: 'ticker',
        bid: 0.0,
        ask: 0.0,
        bid_size: 0.0,
        ask_size: 0.0,
        volume: 0.0,
        dtm: 0,
        leverage: '10x',
        index: 1.3336,
        premium: 0.0,
        last: 0.0,
        change: 0.0,
        suspended: false,
        tag: 'perpetual',
        pair: 'SUI:USD',
        openInterest: 0.0,
        markPrice: 1.3336,
        maturityTime: 0,
        post_only: true,
        volumeQuote: 0.0
      },
      {
        time: 1790149587018,
        product_id: 'OF_XBTUSD_260925_50000_P',
        greeks: {
          delta: -0.00012832103585287596,
          gamma: 3.942985576172651e-8,
          theta: -576.4037838901814,
          vega: 3.162881930084608,
          rho: -0.062452810595259305
        },
        bid_iv: 0,
        ask_iv: 0,
        mark_iv: 2.00657150457,
        extrinsic_value: 0.40938028837,
        leverage: '50x',
        feed: 'ticker',
        bid: 0,
        ask: 0,
        bid_size: 0,
        ask_size: 0,
        volume: 0,
        dtm: 2,
        index: 86138.89,
        last: 0,
        change: 0,
        suspended: false,
        tag: 'week',
        pair: 'XBT:USD',
        openInterest: 1.5,
        markPrice: 0.40938028837,
        maturityTime: 1790323200000,
        post_only: false,
        volumeQuote: 0,
        open: 0,
        high: 0,
        low: 0
      },
      {
        product_id: 'OF_XBTUSD_261002_90000_C',
        feed: 'trade',
        uid: '4f5d9eca-f3c3-4426-8bae-98e88c3b72d8',
        side: 'sell',
        type: 'rfq',
        time: 1790681198385,
        qty: 0.4,
        price: 1.0,
        seq: 2
      }
    ]

    let cryptofacilitiesMapper = createMapper('cryptofacilities', new Date('2019-09-01T00:00:01.2750543Z'))

    for (const message of messages) {
      const mappedMessages = cryptofacilitiesMapper.map(message, new Date('2019-09-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }

    const newerMessages = [
      {
        time: 1680307198986,
        product_id: 'PI_BCHUSD',
        funding_rate: -1.26108093245e-7,
        funding_rate_prediction: -1.43435165757e-7,
        relative_funding_rate: -0.000015670191666667,
        relative_funding_rate_prediction: -0.000017773051388889,
        next_funding_rate_time: 1680307200000,
        feed: 'ticker',
        bid: 123.8,
        ask: 123.9,
        bid_size: 30410.0,
        ask_size: 1000.0,
        volume: 66303.0,
        dtm: 0,
        leverage: '25x',
        index: 123.91,
        premium: -0.0,
        last: 123.8,
        change: 1.4754098360655776,
        suspended: false,
        tag: 'perpetual',
        pair: 'BCH:USD',
        openInterest: 488789.0,
        markPrice: 123.83534812969,
        maturityTime: 0,
        post_only: false,
        volumeQuote: 66303.0
      },
      {
        time: 1664583457790,
        product_id: 'PF_CRVUSD',
        funding_rate: 4.146788625e-7,
        funding_rate_prediction: 0.0000020833245,
        relative_funding_rate: 4.522125e-7,
        relative_funding_rate_prediction: 0.000002269416666667,
        next_funding_rate_time: 1664586000000,
        feed: 'ticker',
        bid: 0.9171,
        ask: 0.9189,
        bid_size: 5467,
        ask_size: 497,
        volume: 28691,
        dtm: 0,
        leverage: '10x',
        index: 0.918,
        premium: 0,
        last: 0.9113,
        change: -1.1926704976688685,
        suspended: false,
        tag: 'perpetual',
        pair: 'CRV:USD',
        openInterest: 17876,
        markPrice: 0.918,
        maturityTime: 0,
        post_only: false,
        volumeQuote: 26683.5382
      },
      {
        time: 1664583458937,
        product_id: 'PF_CRVUSD',
        funding_rate: 4.146788625e-7,
        relative_funding_rate: 4.522125e-7,
        next_funding_rate_time: 1664586000000,
        feed: 'ticker',
        bid: 0.9172,
        ask: 0.9189,
        bid_size: 5467,
        ask_size: 497,
        volume: 28691,
        dtm: 0,
        leverage: '10x',
        index: 0.918,
        premium: 0,
        last: 0.9113,
        change: -1.1926704976688685,
        suspended: false,
        tag: 'perpetual',
        pair: 'CRV:USD',
        openInterest: 17876,
        markPrice: 0.918,
        maturityTime: 0,
        post_only: false,
        volumeQuote: 26683.5382
      },
      {
        time: 1664583502283,
        product_id: 'PF_CRVUSD',
        funding_rate: 4.146788625e-7,
        funding_rate_prediction: 0.0000020833245,
        relative_funding_rate: 4.522125e-7,
        relative_funding_rate_prediction: 0.000002269416666667,
        next_funding_rate_time: 1664586000000,
        feed: 'ticker',
        bid: 0.9175,
        ask: 0.9192,
        bid_size: 512,
        ask_size: 10879,
        volume: 28691,
        dtm: 0,
        leverage: '10x',
        index: 0.918,
        premium: 0,
        last: 0.9113,
        change: -1.1926704976688685,
        suspended: false,
        tag: 'perpetual',
        pair: 'CRV:USD',
        openInterest: 17876,
        markPrice: 0.91835,
        maturityTime: 0,
        post_only: false,
        volumeQuote: 26683.5382
      }
    ]
    cryptofacilitiesMapper = createMapper('cryptofacilities', new Date('2022-09-30T00:00:01.2750543Z'))

    for (const message of newerMessages) {
      const mappedMessages = cryptofacilitiesMapper.map(message, new Date('2022-09-30T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map bitflyer messages', () => {
    const messages = [
      {
        jsonrpc: '2.0',
        method: 'channelMessage',
        params: {
          channel: 'lightning_board_snapshot_BCH_BTC',
          message: {
            mid_price: 0.02891,
            bids: [{ price: 0.0146, size: 0.022 }],
            asks: [{ price: 0.02919, size: 0.14 }]
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'channelMessage',
        params: {
          channel: 'lightning_board_BCH_BTC',
          message: {
            mid_price: 1046397.0,
            bids: [{ price: 1043400.0, size: 0.05 }],
            asks: [{ price: 1046603.0, size: 0.0 }]
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'channelMessage',
        params: {
          channel: 'lightning_executions_FX_BTC_JPY',
          message: [
            {
              id: 1246449270,
              side: 'BUY',
              price: 1046399.0,
              size: 0.01,
              exec_date: '2019-09-01T00:00:11.2256814Z',
              buy_child_order_acceptance_id: 'JRF20190901-000011-748374',
              sell_child_order_acceptance_id: 'JRF20190901-000011-013715'
            },
            {
              id: 1246449271,
              side: 'BUY',
              price: 1046400.0,
              size: 0.002,
              exec_date: '2019-09-01T00:00:11.2256814Z',
              buy_child_order_acceptance_id: 'JRF20190901-000011-748374',
              sell_child_order_acceptance_id: 'JRF20190901-000006-323731'
            }
          ]
        }
      },

      {
        jsonrpc: '2.0',
        method: 'channelMessage',
        params: {
          channel: 'lightning_ticker_BTC_JPY',
          message: {
            product_code: 'BTC_JPY',
            timestamp: '2019-09-01T00:00:01.2477968Z',
            tick_id: 2470920,
            best_bid: 1020000.0,
            best_ask: 1020332.0,
            best_bid_size: 0.03,
            best_ask_size: 0.2,
            total_bid_depth: 875.75561073,
            total_ask_depth: 2073.74153664,
            ltp: 1020001.0,
            volume: 1683.35387311,
            volume_by_product: 1683.35387311
          }
        }
      },
      {
        jsonrpc: '2.0',
        method: 'channelMessage',
        params: {
          channel: 'lightning_ticker_ETH_JPY',
          message: {
            product_code: 'ETH_JPY',
            state: 'RUNNING',
            timestamp: '2021-09-01T00:00:00.2115808Z',
            tick_id: 2830807,
            best_bid: 376592.0,
            best_ask: 376676.0,
            best_bid_size: 0.01,
            best_ask_size: 0.4,
            total_bid_depth: 5234.4333389,
            total_ask_depth: 1511.52678,
            market_bid_size: 0.0,
            market_ask_size: 0.0,
            ltp: 376789.0,
            volume: 37853.5120461,
            volume_by_product: 37853.5120461
          }
        }
      },
      // ETH_USD with no sell orders on 2024-03-01, sent as price 0 and size 0
      {
        jsonrpc: '2.0',
        method: 'channelMessage',
        params: {
          channel: 'lightning_ticker_ETH_USD',
          message: {
            product_code: 'ETH_USD',
            state: 'RUNNING',
            timestamp: '2024-03-01T00:17:28.8402899Z',
            tick_id: 2686572,
            best_bid: 3340.13,
            best_ask: 0,
            best_bid_size: 0.1221158,
            best_ask_size: 0,
            total_bid_depth: 11.7210263,
            total_ask_depth: 0,
            market_bid_size: 0,
            market_ask_size: 0,
            ltp: 3366.68,
            volume: 224.441136,
            volume_by_product: 224.441136,
            preopen_end: null,
            circuit_break_end: null
          }
        }
      }
    ]

    const bitflyerMapper = createMapper('bitflyer')

    for (const message of messages) {
      const mappedMessages = bitflyerMapper.map(message, new Date('2019-09-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map ftx messages', () => {
    const messages = [
      { type: 'subscribed', channel: 'trades', market: 'ALT-PERP' },
      {
        channel: 'orderbook',
        market: 'BTC-1227',
        type: 'partial',
        data: {
          time: 1567296001.3289416,
          checksum: 2240307563,
          bids: [[9805.0, 15.5629]],
          asks: [[9807.75, 20.1695]],
          action: 'partial'
        }
      },
      {
        channel: 'orderbook',
        market: 'BNB-PERP',
        type: 'update',
        data: { time: 1567296005.667879, checksum: 1100190433, bids: [], asks: [[21.0125, 0.0]], action: 'update' }
      },
      {
        channel: 'trades',
        market: 'LTC-PERP',
        type: 'update',
        data: [{ id: null, price: 64.33, size: 0.03, side: 'sell', liquidation: false, time: '2019-09-01T00:00:12.659525+00:00' }]
      },
      {
        channel: 'trades',
        market: 'ETH-PERP',
        type: 'update',
        data: [{ id: 1139499, price: 181.86, size: 0.13, side: 'sell', liquidation: false, time: '2019-10-01T00:00:21.260951+00:00' }]
      },
      {
        channel: 'instrument',
        generated: true,
        market: 'BTC-PERP',
        type: 'update',
        data: {
          stats: { nextFundingRate: 0.0, nextFundingTime: '2020-05-12T13:00:00+00:00', openInterest: 11471.4921, volume: 87818.5334 },
          info: {
            ask: 8791.5,
            bid: 8791.0,
            change1h: 0.0007399396664579658,
            change24h: -0.015014005602240896,
            changeBod: 0.025667950064169876,
            description: 'Bitcoin Perpetual Futures',
            enabled: true,
            expired: false,
            expiryDescription: 'Perpetual',
            group: 'perpetual',
            imfFactor: 0.002,
            index: 8790.512800652727,
            last: 8791.0,
            lowerBound: 8351.0,
            marginPrice: 8791.0,
            mark: 8791.0,
            name: 'BTC-PERP',
            perpetual: true,
            positionLimitWeight: 1.0,
            postOnly: false,
            priceIncrement: 0.5,
            sizeIncrement: 0.0001,
            type: 'perpetual',
            underlying: 'BTC',
            underlyingDescription: 'Bitcoin',
            upperBound: 9232.0,
            volume: 87818.5334,
            volumeUsd24h: 762549880.0517
          }
        }
      },
      {
        channel: 'instrument',
        generated: true,
        market: 'BTC-MOVE-0512',
        type: 'update',
        data: {
          stats: { openInterest: 337.1438, predictedExpirationPrice: 174.41695155220606, strikePrice: 8615.432394555066, volume: 746.7197 },
          info: {
            ask: 266.5,
            bid: 257.5,
            change1h: -0.005597014925373134,
            change24h: -0.18376722817764166,
            changeBod: -0.14170692431561996,
            description: 'Bitcoin MOVE 2020-05-12 Contracts',
            enabled: true,
            expired: false,
            expiry: '2020-05-13T00:00:00+00:00',
            expiryDescription: 'Today',
            group: 'daily',
            imfFactor: 0.002,
            index: 8790.512800652727,
            last: 266.5,
            lowerBound: 0.5,
            marginPrice: 8790.512800652727,
            mark: 266.5,
            moveStart: '2020-05-12T00:00:00+00:00',
            name: 'BTC-MOVE-0512',
            perpetual: false,
            positionLimitWeight: 2.0,
            postOnly: false,
            priceIncrement: 0.5,
            sizeIncrement: 0.0001,
            type: 'move',
            underlying: 'BTC',
            underlyingDescription: 'Bitcoin',
            upperBound: 1149.5,
            volume: 746.7197,
            volumeUsd24h: 227715.1469
          }
        }
      },
      {
        channel: 'instrument',
        generated: true,
        market: 'BRZ-0626',
        type: 'update',
        data: {
          stats: { openInterest: 608187.0, predictedExpirationPrice: 0.17007, volume: 61892.0 },
          info: {
            ask: 0.17137,
            bid: 0.17058,
            change1h: 0.0004105331065626649,
            change24h: -0.005422424348434493,
            changeBod: 0.0004105331065626649,
            description: 'Brazilian Digital Token June 2020 Futures',
            enabled: true,
            expired: false,
            expiry: '2020-06-26T03:00:00+00:00',
            expiryDescription: 'June 2020',
            group: 'quarterly',
            imfFactor: 2e-6,
            index: 0.17007,
            last: 0.17051,
            lowerBound: 0.16157,
            marginPrice: 0.17058,
            mark: 0.17058,
            name: 'BRZ-0626',
            perpetual: false,
            positionLimitWeight: 10.0,
            postOnly: false,
            priceIncrement: 1e-5,
            sizeIncrement: 1.0,
            type: 'future',
            underlying: 'BRZ',
            underlyingDescription: 'Brazilian Digital Token',
            upperBound: 0.17957,
            volume: 61892.0,
            volumeUsd24h: 10557.55092
          }
        }
      },
      {
        channel: 'trades',
        market: 'BTC-PERP',
        type: 'update',
        data: [{ id: 114724653, price: 10683.5, size: 0.0149, side: 'buy', liquidation: true, time: '2020-09-15T00:02:05.787437+00:00' }]
      },
      {
        channel: 'ticker',
        market: 'BTC/EUR',
        type: 'update',
        data: { bid: 54346.0, ask: 54411.0, bidSize: 0.0919, askSize: 0.0048, last: 54315.0, time: 1635206400.0866942 }
      },
      {
        channel: 'instrument',
        generated: true,
        market: 'BTC-PERP',
        type: 'update',
        data: {
          stats: { nextFundingRate: 0.1, nextFundingTime: '2020-05-12T12:00:00+00:00', openInterest: 11471.4921, volume: 87818.5334 },
          info: {
            ask: 8791.5,
            bid: 8791.0,
            change1h: 0.0007399396664579658,
            change24h: -0.015014005602240896,
            changeBod: 0.025667950064169876,
            description: 'Bitcoin Perpetual Futures',
            enabled: true,
            expired: false,
            expiryDescription: 'Perpetual',
            group: 'perpetual',
            imfFactor: 0.002,
            index: 8790.512800652727,
            last: 8791.0,
            lowerBound: 8351.0,
            marginPrice: 8791.0,
            mark: 8791.0,
            name: 'BTC-PERP',
            perpetual: true,
            positionLimitWeight: 1.0,
            postOnly: false,
            priceIncrement: 0.5,
            sizeIncrement: 0.0001,
            type: 'perpetual',
            underlying: 'BTC',
            underlyingDescription: 'Bitcoin',
            upperBound: 9232.0,
            volume: 87818.5334,
            volumeUsd24h: 762549880.0517
          }
        }
      },
      {
        channel: 'orderbook',
        market: 'BTC-PERP',
        type: 'update',
        data: {
          time: 1651872435.2858999,
          checksum: 570490144,
          bids: [
            [36006.0, 2.3987],
            [35958.0, 8.8432]
          ],
          asks: [
            [36043.0, 5.9795],
            [36046.0, 9.7243]
          ],
          action: 'update'
        }
      }
    ]

    const ftxMapper = createMapper('ftx')

    for (const message of messages) {
      const mappedMessages = ftxMapper.map(message, new Date('2019-09-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map coinbase messages', () => {
    const messages = [
      {
        type: 'match',
        trade_id: 216544,
        maker_order_id: '4c2aa376-4bda-4947-84ee-4dc5a6337cba',
        taker_order_id: '247a6eb2-b5c1-42db-b0ac-cb74b85bcac8',
        side: 'buy',
        size: '0.97133855',
        price: '4.97800000',
        product_id: 'ETC-GBP',
        sequence: 253395153,
        time: '2019-08-01T00:00:03.816000Z'
      },
      { type: 'l2update', product_id: 'BTC-EUR', time: '2019-08-01T00:00:03.818Z', changes: [['sell', '9202.54000000', '0.432']] },
      { type: 'l2update', product_id: 'ETH-USD', time: '2019-08-01T00:00:03.869Z', changes: [['buy', '218.21000000', '20.79816319']] },
      {
        product_id: 'BAT-USDC',
        type: 'snapshot',
        bids: [['0.247175', '5299']],
        asks: [['0.257175', '12']]
      },
      {
        type: 'l2update',
        product_id: 'BTC-EUR',
        changes: [
          ['buy', '9202.70', '0.58667860'],
          ['sell', '9222.39', '0.00459825']
        ],
        time: '0001-01-01T00:00:00.000000Z'
      },
      {
        type: 'snapshot',
        product_id: 'YFI-USD',
        asks: [['40584.89', '0.039985']],
        bids: [
          ['40533.24', '0.020416'],
          ['40531.19', '0.-10000']
        ]
      },
      {
        type: 'ticker',
        sequence: 8176375276,
        product_id: 'BTC-USD',
        price: '4095.00000000',
        open_24h: '4094.14000000',
        volume_24h: '3142.70640811',
        low_24h: '4077.01000000',
        high_24h: '4103.00000000',
        volume_30d: '183219.70896887',
        best_bid: '4094.99',
        best_ask: '4095',
        side: 'buy',
        time: '2019-04-01T00:00:04.540000Z',
        trade_id: 61165589,
        last_size: '2.00000000'
      },
      {
        type: 'ticker',
        sequence: 23345076686,
        product_id: 'BTC-USD',
        price: '58800.01',
        open_24h: '58786.46',
        volume_24h: '17374.93342584',
        low_24h: '56873.8',
        high_24h: '59800',
        volume_30d: '582258.79522269',
        best_bid: '58800.00',
        best_ask: '58800.01',
        side: 'buy',
        time: '2021-04-01T00:00:01.618503Z',
        trade_id: 151521557,
        last_size: '0.05'
      },
      {
        type: 'ticker',
        sequence: 50978628538,
        product_id: 'BTC-USD',
        price: '17165.16',
        open_24h: '16437.94',
        volume_24h: '42492.05081975',
        low_24h: '16423.37',
        high_24h: '17259.37',
        volume_30d: '1093827.95195495',
        best_bid: '17165.15',
        best_bid_size: '0.61540890',
        best_ask: '17167.76',
        best_ask_size: '0.18528568',
        side: 'sell',
        time: '2022-12-01T00:00:00.122581Z',
        trade_id: 463751434,
        last_size: '0.05'
      }
    ]

    const coinbaseMapper = createMapper('coinbase')

    for (const message of messages) {
      const mappedMessages = coinbaseMapper.map(message, new Date('2019-09-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map gemini messages', () => {
    const messages = [
      {
        type: 'l2_updates',
        symbol: 'ZECLTC',
        changes: [
          ['buy', '0.688', '51.55728'],
          ['buy', '0.686', '1.168083'],
          ['sell', '15', '0.078285']
        ],
        auction_events: []
      },
      { type: 'trade', symbol: 'BTCUSD', event_id: 8280715334, timestamp: 1569888020080, price: '8325.00', quantity: '0.1', side: 'buy' },
      {
        type: 'l2_updates',
        symbol: 'ETHBTC',
        changes: [
          ['sell', '0.02189', '88.236'],
          ['sell', '0.02184', '4'],
          ['sell', '0.02185', '0'],
          ['sell', '0.02188', '149.57']
        ]
      },
      { type: 'trade', symbol: 'ETHUSD', event_id: 9608228023, timestamp: 1580919901276, price: '200.19', quantity: '100', side: 'block' },
      // Two fills of one order, recorded on 2026-07-01.
      {
        event_id: 1764548046652459,
        price: '58582.55',
        quantity: '0.34178601',
        side: 'sell',
        symbol: 'BTCUSD',
        tid: 2840141012316742,
        timestamp: 1782910882478,
        type: 'trade'
      },
      {
        event_id: 1764548046652459,
        price: '58582.55',
        quantity: '0.0072',
        side: 'sell',
        symbol: 'BTCUSD',
        tid: 2840141012316743,
        timestamp: 1782910882478,
        type: 'trade'
      }
    ]

    const geminiMapper = createMapper('gemini', new Date('2026-07-15T23:59:59.999Z'))

    for (const message of messages) {
      const mappedMessages = geminiMapper.map(message, new Date('2019-09-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map gemini v3 messages', () => {
    const messages = [
      {
        e: 'depthUpdate',
        E: 1783981139947514400,
        s: 'wifusd',
        U: 1764549594389289,
        u: 1764549594389676,
        b: [
          ['0.148800', '11129.36421900'],
          ['0.148900', '49574.82370100']
        ],
        a: []
      },
      {
        E: 1783981140085684200,
        s: 'btcrlusd',
        t: 2840141014190422,
        p: '62145.38000',
        q: '0.0162522200',
        m: true
      },
      {
        u: 1764549594389752,
        E: 1783981140076872200,
        s: 'xrpgusd',
        b: '1.0614900',
        B: '958.69148000',
        a: '1.0615000',
        A: '38.39060000',
        c: '1.0612500',
        C: '4.71027100'
      },
      {
        e: 'depthUpdate',
        E: 1783981199886103586,
        s: 'linkrlusd',
        U: 1764549594426242,
        u: 1764549594426275,
        b: [],
        a: [
          ['7.8537500', '0.00000000'],
          ['7.8538800', '0.00000000'],
          ['7.8537400', '0.00000000']
        ]
      }
    ]

    const geminiMapper = createMapper('gemini', new Date('2026-07-24T00:00:00.000Z'))

    for (const message of messages) {
      const mappedMessages = geminiMapper.map(message, new Date('2026-07-24T00:00:01.275Z'))
      snapshot(mappedMessages)
    }
  })

  test('mark the first gemini v3 depth update per symbol as a snapshot', () => {
    const geminiMapper = createMapper('gemini', new Date('2026-07-24T00:00:00.000Z'))
    const localTimestamp = new Date('2026-07-24T00:00:01.275Z')
    const isSnapshot = (message: any) => geminiMapper.map(message, localTimestamp)[0].isSnapshot

    assert.strictEqual(
      isSnapshot({
        e: 'depthUpdate',
        E: 1784851199088426630,
        s: 'gusdgbp',
        U: 1764550512767893,
        u: 1764550512767893,
        b: [],
        a: [['0.75196', '1325.49900000']]
      }),
      true
    )

    assert.strictEqual(
      isSnapshot({
        e: 'depthUpdate',
        E: 1784851239122227005,
        s: 'gusdgbp',
        U: 1764550512767893,
        u: 1764550512813829,
        b: [['0.75074', '5201.83440000']],
        a: [['0.75150', '5175.25940000']]
      }),
      false
    )

    assert.strictEqual(
      isSnapshot({
        e: 'depthUpdate',
        E: 1784851239118561200,
        s: 'audusd',
        U: 1764550512767846,
        u: 1764550512813818,
        b: [['0.696826630', '3132.880677']],
        a: [['0.697523910', '788.989231']]
      }),
      true
    )

    assert.strictEqual(
      isSnapshot({
        e: 'depthUpdate',
        E: 1784851239118561200,
        s: 'emptybook',
        U: 1764550512813818,
        u: 1764550512813818,
        b: [],
        a: []
      }),
      true
    )
  })

  test('ignore gemini v3 acknowledgement and contract status messages', () => {
    const geminiMapper = createMapper('gemini', new Date('2026-07-24T00:00:00.000Z'))
    const localTimestamp = new Date('2026-07-24T00:00:01.000Z')

    assert.deepStrictEqual(geminiMapper.map({ id: 1, status: 200 }, localTimestamp), [])
    assert.deepStrictEqual(geminiMapper.map({ u: 1764549594389752, E: 1784870400000000000, s: 'btcusd' }, localTimestamp), [])
    assert.deepStrictEqual(
      geminiMapper.map(
        {
          e: 'contractStatus',
          E: 1784870400000,
          s: 'gemi-btc15m2607241200-hi100000',
          k: 'btc15m2607241200',
          c: 'HI100000',
          i: 134794,
          o: 'Awaiting Approval',
          n: 'Approved'
        },
        localTimestamp
      ),
      []
    )
  })

  test('map bitstamp messages', () => {
    const messages = [
      { event: 'bts:subscription_succeeded', channel: 'live_trades_xrpeur', data: {} },
      {
        data: {
          microtimestamp: '1554076803243152',
          amount: 0.0016429999999999999,
          buy_order_id: 3056112169,
          sell_order_id: 3056099349,
          amount_str: '0.00164300',
          price_str: '3651.30',
          timestamp: '1554076803',
          price: 3651.3000000000002,
          type: 0,
          id: 84550458
        },
        event: 'trade',
        channel: 'live_trades_btceur'
      },
      {
        data: { timestamp: '1554076800', microtimestamp: '1554076800436165', bids: [], asks: [['168.75', '2.00000000']] },
        event: 'data',
        channel: 'diff_order_book_bchusd'
      },
      {
        data: {
          timestamp: '1554076800',
          bids: [
            ['51046.31', '0.04249473'],
            ['60000.00', '0.00040718']
          ],
          asks: [
            ['168.75', '2.00000000'],
            ['168.76', '0.49428809']
          ]
        },
        event: 'snapshot',
        channel: 'diff_order_book_bchusd',
        generated: true
      },
      {
        data: {
          timestamp: '1554076800',
          microtimestamp: '1554076801338397',
          bids: [
            ['51046.31', '0.04249473'],
            ['60000.00', '0.00040718']
          ],
          asks: [
            ['168.75', '2.00000000'],
            ['168.76', '0.49428809']
          ]
        },
        event: 'snapshot',
        channel: 'diff_order_book_btcusd',
        generated: true
      },
      {
        data: {
          timestamp: '1554076801',
          microtimestamp: '1554076801338397',
          bids: [],
          asks: [
            ['169.28', '180.00000000'],
            ['170.16', '360.00000000']
          ]
        },
        event: 'data',
        channel: 'diff_order_book_bchusd'
      },
      {
        data: {
          microtimestamp: '1569888000557673',
          amount: 0.02834,
          buy_order_id: 4173504870,
          sell_order_id: 4173504860,
          amount_str: '0.02834000',
          price_str: '8304.47',
          timestamp: '1569888000',
          price: 8304.47,
          type: 0,
          id: 98000129
        },
        event: 'trade',
        channel: 'live_trades_btcusd'
      }
    ]

    const bitstampMapper = createMapper('bitstamp')

    for (const message of messages) {
      const mappedMessages = bitstampMapper.map(message, new Date('2019-09-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map bitstamp perpetual messages', () => {
    const bitstampMapper = createMapper('bitstamp')
    // Recorded 2026-10-06: an ETH perpetual funding update, a trade whose id exceeds Number.MAX_SAFE_INTEGER, and the next funding update.
    const messages: [string, any][] = [
      [
        '2026-10-06T11:08:20.0016394Z',
        {
          data: {
            market: 'ethusd-perp',
            mark_price: '2712.50512196',
            index_price: '2712.21',
            funding_rate: '0',
            timestamp: '1791284899',
            next_funding_time: '1791302400'
          },
          channel: 'funding_rate_ethusd-perp',
          event: 'funding_rate_saved'
        }
      ],
      [
        '2026-10-06T11:08:20.1846384Z',
        {
          data: {
            id: 2009608907068030976,
            id_str: '2009608907068030976',
            type: 1,
            sell_order_id: 2058034894905472,
            buy_order_id: 2058034796798081,
            amount: 0.713,
            amount_str: '0.713',
            price: 2712.7,
            price_str: '2712.7',
            microtimestamp: '1791284900173000',
            timestamp: '1791284900173'
          },
          channel: 'live_trades_ethusd-perp',
          event: 'trade'
        }
      ],
      [
        '2026-10-06T11:08:20.9458590Z',
        {
          data: {
            market: 'ethusd-perp',
            mark_price: '2712.19867268',
            index_price: '2711.9016666666666',
            funding_rate: '0',
            timestamp: '1791284900',
            next_funding_time: '1791302400'
          },
          channel: 'funding_rate_ethusd-perp',
          event: 'funding_rate_saved'
        }
      ]
    ]
    for (const [localTimestamp, message] of messages) {
      snapshot(bitstampMapper.map(message, new Date(localTimestamp)))
    }
  })

  test('map bitstamp perpetual ticker messages', () => {
    const bitstampMapper = createMapper('bitstamp')
    // Recorded 2026-10-06: the recorder-generated REST ticker of the BTC perpetual and the funding update of the same second.
    const messages: [string, any][] = [
      [
        '2026-10-06T14:07:54.8000000Z',
        {
          data: {
            timestamp: '1791295674',
            open: '85806',
            high: '86694',
            low: '84976',
            last: '86166',
            volume: '161.74999',
            vwap: '85989',
            bid: '86167',
            ask: '86168',
            side: '1',
            open_24: '86668',
            percent_change_24: '-0.58',
            market_type: 'PERPETUAL',
            pair: 'BTC/USD-PERP',
            market: 'BTC/USD-PERP',
            index_price: '86170.228',
            mark_price: '86175.54663002',
            open_interest: '76.65505',
            open_interest_value: '6605790.835701514601'
          },
          channel: 'ticker_btcusd-perp',
          event: 'ticker',
          generated: true
        }
      ],
      [
        '2026-10-06T14:07:54.9231614Z',
        {
          data: {
            market: 'btcusd-perp',
            mark_price: '86172.67972394',
            index_price: '86167.42866666667',
            funding_rate: '0.000074',
            timestamp: '1791295674',
            next_funding_time: '1791302400'
          },
          channel: 'funding_rate_btcusd-perp',
          event: 'funding_rate_saved'
        }
      ]
    ]
    for (const [localTimestamp, message] of messages) {
      snapshot(bitstampMapper.map(message, new Date(localTimestamp)))
    }
  })

  test('map kraken messages', () => {
    const messages = [
      [170, [['0.01136500', '2.51146536', '1561939201.587070', 's', 'l', '']], 'trade', 'LTC/XBT'],
      [
        14,
        [
          ['9482.40000', '0.01596347', '1561939258.512503', 's', 'l', ''],
          ['9488.20000', '0.28522465', '1561939258.557040', 'b', 'l', '']
        ],
        'trade',
        'XBT/EUR'
      ],
      [468, { b: [['87.60000000', '35.02658459', '1561939258.527900']] }, 'book-1000', 'XMR/USD'],
      [
        741,
        {
          a: [
            ['413.900000', '27.71904764', '1561939258.527125'],
            ['403.500000', '0.00000000', '1561939258.530503'],
            ['400.300000', '0.00000000', '1561939258.534680']
          ]
        },
        { b: [['400.000000', '3.38983321', '1561939258.526326']] },
        'book-1000',
        'BCH/USD'
      ],
      [
        754,
        {
          b: [
            ['352.000000', '33.95500000', '1561939258.538807'],
            ['351.500000', '5.89527900', '1561939258.548498']
          ]
        },
        'book-1000',
        'BCH/EUR'
      ],
      [
        923,
        {
          as: [['0.102987', '3.00000000', '1561939199.992830']],
          bs: [['0.102810', '2.00000000', '1561635364.836639']]
        },
        ,
        'book-1000',
        'ADA/CAD'
      ],
      [325, ['43770.20000', '43770.30000', '1633053779.916349', '0.00917717', '0.31670440'], 'spread', 'XBT/USD'],
      [545, ['0.000000000', '0.000000000', '0.000000', '0.00000000', '0.00000000'], 'spread', 'LINK/ETH']
    ]

    const krakenMapper = createMapper('kraken', new Date('2019-09-01T00:00:01.2750543Z'))

    for (const message of messages) {
      const mappedMessages = krakenMapper.map(message, new Date('2019-09-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map kraken v2 messages', () => {
    const messages = [
      {
        channel: 'trade',
        type: 'snapshot',
        data: [
          {
            symbol: 'BTC/USD',
            side: 'buy',
            price: 100.1,
            qty: 0.25,
            trade_id: 122,
            timestamp: '2026-07-10T00:00:00.023456Z'
          }
        ]
      },
      {
        channel: 'trade',
        type: 'update',
        data: [
          {
            symbol: 'BTC/USD',
            side: 'buy',
            price: 100.1,
            qty: 0.25,
            trade_id: 123,
            timestamp: '2026-07-10T00:00:00.123456Z'
          }
        ]
      },
      {
        channel: 'book',
        type: 'snapshot',
        data: [
          {
            symbol: 'AAPLx/USD',
            bids: [{ price: 199.9, qty: 1.2 }],
            asks: [{ price: 200.1, qty: 0.8 }],
            checksum: 123456,
            timestamp: '2026-07-10T00:00:01.123457Z'
          }
        ]
      },
      {
        channel: 'book',
        type: 'update',
        data: [
          {
            symbol: 'BTC/USD',
            bids: [{ price: 99.9, qty: 0.5 }],
            asks: [],
            timestamp: '2026-07-10T00:00:01.223456Z'
          }
        ]
      },
      {
        channel: 'ticker',
        type: 'update',
        data: [
          {
            symbol: 'BTC/USD',
            bid: 99.9,
            bid_qty: 1.2,
            ask: 100.1,
            ask_qty: 2.3,
            timestamp: '2026-07-10T00:00:02.123456Z'
          }
        ]
      },
      {
        channel: 'ticker',
        type: 'update',
        data: [
          {
            symbol: 'ANETx/USD',
            bid: 0,
            bid_qty: 0,
            ask: 0,
            ask_qty: 0,
            timestamp: '1970-01-01T00:00:00.000000Z'
          }
        ]
      }
    ]

    const krakenMapper = createMapper('kraken', new Date('2026-07-10T00:00:00.000Z'))

    for (const message of messages) {
      const mappedMessages = krakenMapper.map(message, new Date('2026-07-10T00:00:03.275054Z'))
      snapshot(mappedMessages)
    }
  })

  test('map huobi messages', () => {
    const messages = [
      { id: null, subbed: 'market.BTC_CW.trade.detail', ts: 1572912001262, status: 'ok' },
      {
        ch: 'market.BTC_CW.detail',
        ts: 1572912000995,
        tick: {
          id: 1572912000,
          mrid: 25102925110,
          open: 9323.85,
          close: 9435.15,
          high: 9650,
          low: 9273.49,
          amount: 45646.1037938786755718562979596368747611432,
          vol: 4260726,
          count: 85611
        }
      },

      {
        ch: 'market.BTC_NW.depth.step0',
        ts: 1572912001193,
        tick: {
          mrid: 25102925648,
          id: 1572912001,
          bids: [
            [9467.21, 35],
            [9467.2, 132]
          ],
          asks: [
            [9469.88, 20],
            [9470.38, 8]
          ],
          ts: 1572912001180,
          version: 1572912001,
          ch: 'market.BTC_NW.depth.step0'
        }
      },
      {
        ch: 'market.ETH_CQ.trade.detail',
        ts: 1572912028352,
        tick: {
          id: 25102975022,
          ts: 1572912028237,
          data: [{ amount: 62, ts: 1572912028237, id: 251029750220000, price: 190.031, direction: 'sell' }]
        }
      },
      {
        ch: 'market.BCH_CQ.depth.step0',
        ts: 1572912028401,
        update: true,
        tick: {
          mrid: 25102974989,
          id: 1572912028,
          bids: [
            [290.864, 1],
            [290.966, 0]
          ],
          asks: [[299.375, 734]],
          ts: 1572912028381,
          version: 1572912028,
          ch: 'market.BCH_CQ.depth.step0'
        }
      },

      {
        ch: 'market.mexbtc.depth.step0',
        ts: 1572911920067,
        tick: {
          bids: [
            [6.22e-8, 45542.05],
            [6.21e-8, 663504.55]
          ],
          asks: [
            [6.35e-8, 1033141.41],
            [6.4e-8, 269808.94]
          ],
          version: 100033171703,
          ts: 1572911920032
        }
      },

      {
        ch: 'market.mexbtc.trade.detail',
        ts: 1572911088789,
        tick: {
          id: 100033171587,
          ts: 1572911088761,
          data: [
            { id: 10003317158754670853281, ts: 1572911088761, tradeId: 100027416191, amount: 1569.86, price: 6.37e-8, direction: 'buy' }
          ]
        }
      },
      {
        ch: 'market.mexbtc.trade.detail',
        ts: 1572911088790,
        tick: {
          id: 100033171588,
          ts: 1572911088761,
          data: [
            { id: 10003317158754670853281, ts: 1572911088761, tradeId: 100027416192, amount: 1569.86, price: 6.37e-8, direction: 'buy' }
          ]
        }
      },
      {
        ch: 'market.waxpbtc.depth.step0',
        ts: 1572912002010,
        update: true,
        tick: { bids: [], asks: [], ts: 1572912002001, version: 100052331172 }
      },
      {
        ch: 'market.ontusdt.depth.step0',
        ts: 1572912001077,
        tick: {
          bids: [[0.9073, 1877.1994]],
          asks: [
            [0.9087, 1.07],
            [0.9088, 1760.6161]
          ],
          ts: 1572912001027,
          version: 100305412446
        }
      },
      {
        ch: 'market.xmrbtc.trade.detail',
        ts: 1572879775938,
        tick: {
          id: 100201717928,
          ts: 1571238239378,
          data: [{ id: '10020171792852100010452', amount: 6.5286, price: 0.006663, direction: 'buy', ts: 1571238239378 }]
        }
      },
      {
        ch: 'market.xmrbtc.trade.detail',
        ts: 1572879775938,
        tick: {
          id: 100201717928,
          ts: 1571238239378,
          data: [{ id: '100201717928521000104525', amount: 6.5286, price: 0.006663, direction: 'buy', ts: 1571238239379 }]
        }
      },
      {
        ch: 'market.dtabtc.depth.step0',
        ts: 1572912002012,
        update: true,
        tick: {
          bids: [[4.37e-8, 731389.72]],
          asks: [
            [1.55e-7, 437407.32],
            [4.75e-8, 0]
          ],
          ts: 1572912002002,
          version: 100058542239
        }
      },
      {
        ch: 'market.BTC_CQ.depth.size_150.high_freq',
        tick: {
          asks: [
            [10866.01, 137],

            [10900.06, 35]
          ],
          bids: [
            [10866, 3166],

            [10847.44, 30]
          ],
          ch: 'market.BTC_CQ.depth.size_150.high_freq',
          event: 'snapshot',
          id: 45961927810,
          mrid: 45961927810,
          ts: 1581552001187,
          version: 25630954
        },
        ts: 1581552001189
      },
      {
        ch: 'market.BTC_NW.depth.size_150.high_freq',
        tick: {
          asks: [],
          bids: [
            [10489.55, 0],
            [10361.14, 385]
          ],
          ch: 'market.BTC_NW.depth.size_150.high_freq',
          event: 'update',
          id: 45961928082,
          mrid: 45961928082,
          ts: 1581552001275,
          version: 23596415
        },
        ts: 1581552001277
      },
      {
        ch: 'market.btcusdt.mbp.150',
        ts: 1593561601106,
        tick: {
          seqNum: 109409288253,
          prevSeqNum: 109409288226,
          asks: [[9138.67, 0.036178]],
          bids: []
        }
      }
    ]

    let huobi = createMapper('huobi', new Date('2019-12-01T00:00:01.2750543Z'))

    for (const message of messages) {
      const mappedMessages = huobi.map(message, new Date('2019-12-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }

    const messagesWithMBPData = [
      {
        ch: 'market.btcusdt.mbp.150',
        ts: 1593561600691,
        tick: {
          seqNum: 109409288130,
          prevSeqNum: 109409288078,
          asks: [
            [9138.61, 0.033785],
            [9138.67, 0.0],
            [9138.93, 0.0622],
            [9144.0, 0.201447],
            [9144.01, 0.0]
          ],
          bids: [
            [9137.67, 4.129547],
            [9135.96, 0.0],
            [9135.95, 0.3],
            [9134.67, 0.2],
            [9134.1, 0.0],
            [9133.12, 0.0],
            [9131.68, 0.02059],
            [9131.67, 0.0],
            [9131.64, 0.0],
            [9129.34, 0.0],
            [9126.86, 0.05],
            [9126.81, 1.141568],
            [9126.78, 0.021],
            [9126.68, 0.8385]
          ]
        }
      },
      {
        ch: 'market.btcusdt.mbp.150',
        ts: 1593561600793,
        tick: {
          seqNum: 109409288160,
          prevSeqNum: 109409288130,
          asks: [
            [9138.6, 0.010259],
            [9138.61, 0.01767],
            [9138.67, 0.014126],
            [9145.18, 0.0],
            [9145.4, 0.014157],
            [9146.84, 0.0]
          ],
          bids: [
            [9137.67, 4.683547],
            [9135.95, 0.4998],
            [9134.1, 0.019023],
            [9133.17, 0.22827],
            [9131.87, 0.513608],
            [9131.68, 0.001352],
            [9129.19, 0.856013],
            [9126.86, 0.0],
            [9126.81, 0.0],
            [9126.78, 0.0],
            [9126.68, 0.0]
          ]
        }
      },
      {
        ch: 'market.btcusdt.mbp.150',
        ts: 1593561600901,
        tick: {
          seqNum: 109409288204,
          prevSeqNum: 109409288160,
          asks: [
            [9138.6, 0.0],
            [9138.61, 0.0],
            [9138.67, 0.033924],
            [9144.0, 0.05],
            [9146.84, 1.0],
            [9146.9, 0.001598]
          ],
          bids: [
            [9134.5, 0.002232],
            [9134.4, 0.164064],
            [9126.94, 0.0]
          ]
        }
      },
      {
        ch: 'market.btcusdt.mbp.150',
        ts: 1593561601005,
        tick: {
          seqNum: 109409288226,
          prevSeqNum: 109409288204,
          asks: [
            [9138.67, 0.042194],
            [9144.0, 0.069238],
            [9145.4, 0.030582],
            [9146.18, 0.132209],
            [9146.9, 0.0]
          ],
          bids: [
            [9135.96, 0.0622],
            [9135.78, 0.0],
            [9131.7, 0.007665],
            [9127.0, 0.0]
          ]
        }
      },
      {
        id: '1',
        status: 'ok',
        ts: 1593561601666,
        rep: 'market.btcusdt.mbp.150',
        data: {
          bids: [
            [9137.67, 4.683547],
            [9137.35, 0.0089],
            [9137.17, 0.00606],
            [9137.06, 0.11]
          ],
          asks: [
            [9137.68, 0.190075],
            [9137.75, 0.01],
            [9138.23, 0.010945],
            [9138.27, 0.131941],
            [9138.47, 0.003],
            [9138.6, 0.010259],
            [9138.61, 0.01767],
            [9138.62, 0.0074],
            [9138.67, 0.014126]
          ],
          seqNum: 109409288160
        }
      },
      {
        ch: 'market.btcusdt.mbp.150',
        ts: 1593561601727,
        tick: {
          seqNum: 109409288576,
          prevSeqNum: 109409288500,
          asks: [[9137.68, 3.691799]],
          bids: [[9137.67, 2.389677]]
        }
      },
      {
        ch: 'market.btcusdt.bbo',
        ts: 1575158404058,
        tick: {
          seqId: 103273695595,
          ask: 7543.59,
          askSize: 2.323241,
          bid: 7541.16,
          bidSize: 0.002329,
          quoteTime: 1575158404057,
          symbol: 'btcusdt'
        }
      },
      {
        ch: 'market.btchusd.bbo',
        ts: 1588227079008,
        tick: { ask: 9434.09, askSize: 0.3, bid: 9422.13, bidSize: 0.3, quoteTime: 1588227079007, symbol: 'btchusd' }
      },
      // Recorded, newest trade first
      {
        ch: 'market.btcusdt.trade.detail',
        ts: 1796133649326,
        tick: {
          id: 196052077220,
          ts: 1796133649325,
          data: [
            {
              id: 1960520772201742035036872347,
              ts: 1796133649325,
              tradeId: 103670752869,
              amount: 0.001807,
              price: 60595.95,
              direction: 'sell',
              isRpiTrade: false
            },
            {
              id: 1960520772201742032780330753,
              ts: 1796133649325,
              tradeId: 103670752868,
              amount: 2.9649298597194e-5,
              price: 60597.4,
              direction: 'sell',
              isRpiTrade: false
            }
          ]
        }
      }
    ]

    huobi = createMapper('huobi', new Date('2020-07-03T00:00:01.2750543Z'))

    for (const message of messagesWithMBPData) {
      const mappedMessages = huobi.map(message, new Date('2020-07-03T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map huobi-dm, messages', () => {
    const messages = [
      {
        ch: 'market.BCH_NQ.depth.size_150.high_freq',
        tick: {
          ch: 'market.BCH_NQ.depth.size_150.high_freq',
          event: 'snapshot',
          id: 73813475013,
          mrid: 73813475013,
          ts: 1592130042862,
          version: 5
        },
        ts: 1592130042866
      },
      {
        ch: 'market.BCH_NQ.depth.size_150.high_freq',
        tick: {
          asks: [],
          bids: [[228.191, 7999]],
          ch: 'market.BCH_NQ.depth.size_150.high_freq',
          event: 'update',
          id: 74013930075,
          mrid: 74013930075,
          ts: 1592200802699,
          version: 8
        },
        ts: 1592200802700
      },
      {
        ch: 'market.ETH_NW.basis.1min.open',
        ts: 1592915100011,
        tick: {
          id: 1592915040,
          index_price: '243.466431823',
          contract_price: '244.126',
          basis: '0.659568177',
          basis_rate: '0.0027090723434083340276793275670103096'
        }
      },
      {
        ch: 'market.ETH_NW.open_interest',
        generated: true,
        data: [
          { volume: 648420.0, amount: 26550.216194968553459119, symbol: 'ETH', contract_type: 'next_week', contract_code: 'ETH200703' }
        ],
        ts: 1592915103195
      },
      {
        op: 'notify',
        topic: 'public.BSV.contract_info',
        ts: 1592915141957,
        event: 'snapshot',
        data: [
          {
            symbol: 'BSV',
            contract_code: 'BSV200626',
            contract_type: 'this_week',
            contract_size: 10.0,
            price_tick: 0.001,
            delivery_date: '20200626',
            create_date: '20200306',
            contract_status: 1
          }
        ]
      },
      {
        op: 'notify',
        topic: 'public.BTC.liquidation_orders',
        ts: 1593561769911,
        data: [
          {
            symbol: 'BTC',
            contract_code: 'BTC200703',
            direction: 'sell',
            offset: 'close',
            volume: 1450,
            price: 9062.71,
            created_at: 1593561769833
          }
        ]
      },
      {
        op: 'notify',
        topic: 'public.BTC.contract_info',
        ts: 1593561601464,
        event: 'init',
        data: [
          {
            symbol: 'BTC',
            contract_code: 'BTC200703',
            contract_type: 'this_week',
            contract_size: 100,
            price_tick: 0.01,
            delivery_date: '20200703',
            create_date: '20200612',
            contract_status: 1
          },
          {
            symbol: 'BTC',
            contract_code: 'BTC200710',
            contract_type: 'next_week',
            contract_size: 100,
            price_tick: 0.01,
            delivery_date: '20200710',
            create_date: '20200619',
            contract_status: 1
          },
          {
            symbol: 'BTC',
            contract_code: 'BTC200925',
            contract_type: 'quarter',
            contract_size: 100,
            price_tick: 0.01,
            delivery_date: '20200925',
            create_date: '20200605',
            contract_status: 1
          },
          {
            symbol: 'BTC',
            contract_code: 'BTC201225',
            contract_type: 'next_quarter',
            contract_size: 100,
            price_tick: 0.01,
            delivery_date: '20201225',
            create_date: '20200612',
            contract_status: 1
          }
        ]
      },
      {
        op: 'notify',
        topic: 'public.BTC.liquidation_orders',
        ts: 1593561773080,
        data: [
          {
            symbol: 'BTC',
            contract_code: 'BTC200925',
            direction: 'sell',
            offset: 'close',
            volume: 319,
            price: 9115.43,
            created_at: 1593561773025
          }
        ]
      },
      {
        op: 'notify',
        topic: 'public.BTC.liquidation_orders',
        ts: 1593593169204,
        data: [
          {
            symbol: 'BTC',
            contract_code: 'BTC200703',
            direction: 'buy',
            offset: 'close',
            volume: 218,
            price: 9244.08,
            created_at: 1593593169156
          }
        ]
      },
      {
        ch: 'market.BTC_CW.bbo',
        ts: 1593561603501,
        tick: {
          mrid: 77909396157,
          id: 1593561603,
          bid: [9142.12, 6091],
          ask: [9142.13, 68],
          ts: 1593561603500,
          version: 77909396157,
          ch: 'market.BTC_CW.bbo'
        }
      },
      {
        ch: 'market.BTC_CW.bbo',
        ts: 1633046407225,
        tick: {
          mrid: 147102064535,
          id: 1633046407,
          bid: [43812.82, 7],
          ask: [43829.95, 3],
          ts: 1633046407225,
          version: 147102064535,
          ch: 'market.BTC_CW.bbo'
        }
      }
    ]

    const huobiDM = createMapper('huobi-dm')

    for (const message of messages) {
      const mappedMessages = huobiDM.map(message, new Date('2019-12-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map huobi-dm-swap, messages', () => {
    const messages = [
      { op: 'sub', cid: '14', topic: 'public.BTC-USD.liquidation_orders', ts: 1592904821340, 'err-code': 0 },
      { id: '1', subbed: 'market.ZEC-USD.trade.detail', ts: 1592904820310, status: 'ok' },
      {
        ch: 'market.BSV-USD.trade.detail',
        ts: 1592904815036,
        tick: {
          id: 9530684332,
          ts: 1592904814962,
          data: [{ amount: 8, ts: 1592904814962, id: 95306843320000, price: 177.3, direction: 'sell' }]
        }
      },
      {
        ch: 'market.BSV-USD.trade.detail',
        ts: 1592904821252,
        tick: {
          id: 9530712324,
          ts: 1592904821209,
          data: [{ amount: 80, ts: 1592904821209, id: 95307123240000, price: 177.3, direction: 'sell' }]
        }
      },
      {
        ch: 'market.BCH-USD.depth.size_150.high_freq',
        tick: {
          asks: [],
          bids: [[239.34, 1021]],
          ch: 'market.BCH-USD.depth.size_150.high_freq',
          event: 'update',
          id: 9530712377,
          mrid: 9530712377,
          ts: 1592904821308,
          version: 164176090
        },
        ts: 1592904821309
      },
      {
        ch: 'market.BTC-USD.basis.1min.open',
        ts: 1592904821703,
        tick: {
          id: 1592904780,
          index_price: '9582.975',
          contract_price: '9590.1',
          basis: '7.125',
          basis_rate: '0.0007435060615309963763862474857755551'
        }
      },
      {
        ch: 'market.BTC-USD.open_interest',
        generated: true,
        data: [{ volume: 1711705.0, amount: 17841.411298728371899103, symbol: 'BTC', contract_code: 'BTC-USD' }],
        ts: 1592904823141
      },
      {
        op: 'notify',
        topic: 'public.BTC-USD.funding_rate',
        ts: 1592904820339,
        data: [
          {
            symbol: 'BTC',
            contract_code: 'BTC-USD',
            fee_asset: 'BTC',
            funding_time: '1592904780000',
            funding_rate: '0.000100000000000000',
            estimated_rate: '0.000113655663368468',
            settlement_time: '1592913600000'
          }
        ]
      },
      {
        op: 'notify',
        topic: 'public.ETH-USD.liquidation_orders',
        ts: 1593610492198,
        data: [
          {
            symbol: 'ETH',
            contract_code: 'ETH-USD',
            direction: 'buy',
            offset: 'close',
            volume: 231,
            price: 229.95,
            created_at: 1593610492167
          }
        ]
      },
      {
        op: 'notify',
        topic: 'public.BSV-USD.liquidation_orders',
        ts: 1593585531616,
        data: [
          {
            symbol: 'BSV',
            contract_code: 'BSV-USD',
            direction: 'sell',
            offset: 'close',
            volume: 3,
            price: 153.28,
            created_at: 1593585531562
          }
        ]
      },
      {
        ch: 'market.BTC-USD.bbo',
        ts: 1630454400735,
        tick: {
          mrid: 114759822380,
          id: 1630454400,
          bid: [47152.3, 1436],
          ask: [47152.4, 4635],
          ts: 1630454400734,
          version: 114759822380,
          ch: 'market.BTC-USD.bbo'
        }
      }
    ]

    const huobiDMSwap = createMapper('huobi-dm-swap')

    for (const message of messages) {
      const mappedMessages = huobiDMSwap.map(message, new Date('2019-12-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map huobi-dm-linear-swap, messages', () => {
    const messages = [
      { id: '3', subbed: 'market.BTC-USDT.depth.size_150.high_freq', ts: 1606780800116, status: 'ok' },
      { op: 'sub', cid: '1', topic: 'public.BTC-USDT.funding_rate', ts: 1606780803260, 'err-code': 0 },

      {
        ch: 'market.EOS-USDT.trade.detail',
        ts: 1606780814945,
        tick: {
          id: 291891365,
          ts: 1606780814931,
          data: [{ amount: 6, ts: 1606780814931, id: 2918913650000, price: 3.2639, direction: 'buy' }]
        }
      },
      {
        ch: 'market.EOS-USDT.trade.detail',
        ts: 1606780832971,
        tick: {
          id: 291892467,
          ts: 1606780832955,
          data: [{ amount: 30, ts: 1606780832955, id: 2918924670000, price: 3.2658, direction: 'buy' }]
        }
      },

      {
        ch: 'market.ETC-USDT.depth.size_150.high_freq',
        tick: {
          asks: [
            [6.7918, 118],
            [6.7941, 0]
          ],
          bids: [],
          ch: 'market.ETC-USDT.depth.size_150.high_freq',
          event: 'update',
          id: 826962660,
          mrid: 826962660,
          ts: 1606780833036,
          version: 27290512
        },
        ts: 1606780833036
      },

      {
        ch: 'market.BTC-USDT.basis.1min.close',
        ts: 1606780806356,
        tick: {
          id: 1606780800,
          index_price: '19695.41',
          contract_price: '19717.9',
          basis: '22.49',
          basis_rate: '0.0011418904201537312500729865486425517'
        }
      },

      {
        ch: 'market.BTC-USDT.open_interest',
        generated: true,
        data: [{ volume: 3063121.0, amount: 3063.121, symbol: 'BTC', value: 60398313.5659, contract_code: 'BTC-USDT' }],
        ts: 1606780807036
      },

      {
        op: 'notify',
        topic: 'public.BTC-USDT.funding_rate',
        ts: 1606780803260,
        data: [
          {
            symbol: 'BTC',
            contract_code: 'BTC-USDT',
            fee_asset: 'USDT',
            funding_time: '1606780800000',
            funding_rate: '0.000100000000000000',
            estimated_rate: '0.000236636095370214',
            settlement_time: '1606780800000'
          }
        ]
      },

      {
        op: 'notify',
        topic: 'public.BTC-USDT.liquidation_orders',
        ts: 1608226502344,
        data: [
          {
            symbol: 'BTC',
            contract_code: 'BTC-USDT',
            direction: 'sell',
            offset: 'close',
            volume: 227.0,
            price: 23350.5,
            created_at: 1608226502284,
            amount: 0.227,
            trade_turnover: 5300.5635
          }
        ]
      },
      {
        ch: 'market.BTC-USDT.bbo',
        ts: 1630454400495,
        tick: {
          mrid: 64797873746,
          id: 1630454400,
          bid: [47176.5, 1],
          ask: [47176.6, 9249],
          ts: 1630454400495,
          version: 64797873746,
          ch: 'market.BTC-USDT.bbo'
        }
      },
      {
        ch: 'market.BTC-USDT.trade.detail',
        ts: 1666114554581,
        tick: {
          id: 118655891999,
          ts: 1666114554480,
          data: [
            { amount: 2, quantity: 0.002, trade_turnover: 38.85, ts: 1666114554480, id: 1186558919990000, price: 19425, direction: '' }
          ]
        }
      }
    ]

    const huobiDMSwap = createMapper('huobi-dm-linear-swap')

    for (const message of messages) {
      const mappedMessages = huobiDMSwap.map(message, new Date('2020-12-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('Huobi caches open interest until the next basis or funding message', () => {
    // Recorded on 2026-09-24, 00:00 UTC, with each OI message followed by its next ticker source.
    const cases = [
      {
        exchange: 'huobi-dm',
        openInterest: {
          localTimestamp: '2026-09-24T00:00:02.5424071Z',
          message: {
            ch: 'market.BTC_CW.open_interest',
            generated: true,
            data: [
              {
                volume: 415,
                amount: 0.49445100866218594,
                symbol: 'BTC',
                contract_type: 'this_week',
                contract_code: 'BTC260925',
                trade_amount: 5.957261130112563,
                trade_volume: 5072,
                trade_turnover: 507200
              }
            ],
            ts: 1790208002538
          }
        },
        nextTicker: {
          localTimestamp: '2026-09-24T00:00:58.3860651Z',
          message: {
            ch: 'market.BTC_CW.basis.1min.close',
            tick: {
              id: 1790208000,
              index_price: '84450.89333333333',
              contract_price: '83931.47',
              basis: '-519.42333333333',
              basis_rate: '-0.00615059607816262319193134559155337'
            },
            ts: 1790208058383
          }
        }
      },
      {
        exchange: 'huobi-dm-swap',
        openInterest: {
          localTimestamp: '2026-09-24T00:00:02.8562547Z',
          message: {
            ch: 'market.BTC-USD.open_interest',
            generated: true,
            data: [
              {
                volume: 176823,
                amount: 209.59656723583066,
                symbol: 'BTC',
                contract_code: 'BTC-USD',
                trade_amount: 141.92348663960905,
                trade_volume: 120402,
                trade_turnover: 12040200
              }
            ],
            ts: 1790208002852
          }
        },
        nextTicker: {
          localTimestamp: '2026-09-24T00:00:05.0385187Z',
          message: {
            op: 'notify',
            topic: 'public.BTC-USD.funding_rate',
            ts: 1790208005036,
            data: [
              {
                symbol: 'BTC',
                contract_code: 'BTC-USD',
                fee_asset: 'BTC',
                funding_time: '1790208005000',
                funding_rate: '0.000100000000000000',
                estimated_rate: null,
                settlement_time: '1790236800000'
              }
            ]
          }
        }
      },
      {
        exchange: 'huobi-dm-linear-swap',
        openInterest: {
          localTimestamp: '2026-09-24T00:00:01.4744491Z',
          message: {
            ch: 'market.BTC-USDT.open_interest',
            generated: true,
            data: [
              {
                volume: 25952001,
                amount: 25952.001,
                symbol: 'BTC',
                value: 2189292637.9593,
                contract_code: 'BTC-USDT',
                trade_amount: 10157.394,
                trade_volume: 10157394,
                trade_turnover: 864635455.6818,
                business_type: 'swap',
                pair: 'BTC-USDT',
                contract_type: 'swap',
                trade_partition: 'USDT'
              }
            ],
            ts: 1790208001461
          }
        },
        nextTicker: {
          localTimestamp: '2026-09-24T00:00:03.3908656Z',
          message: {
            ch: 'market.BTC-USDT.basis.1min.close',
            tick: {
              id: 1790207940,
              index_price: '84395.55857142857',
              contract_price: '84359.3',
              basis: '-36.25857142857',
              basis_rate: '-0.00042962653535709928319732558974877'
            },
            ts: 1790208000261
          }
        }
      }
    ]

    for (const { exchange, openInterest, nextTicker } of cases) {
      const mapper = normalizeDerivativeTickers(exchange as Exchange, new Date(openInterest.localTimestamp))
      assert.deepStrictEqual(Array.from(mapper.map(openInterest.message, new Date(openInterest.localTimestamp)) ?? []), [])
      const tickers = Array.from(mapper.map(nextTicker.message, new Date(nextTicker.localTimestamp)) ?? [])
      assert.strictEqual(tickers.length, 1)
      assert.strictEqual(tickers[0].openInterest, openInterest.message.data[0].volume)
      snapshot(tickers)
    }
  })

  test('map huobi-dm-options, messages', () => {
    const messages = [
      {
        ch: 'market.BTC-USDT-201204-C-17000.trade.detail',
        ts: 1606743006033,
        tick: {
          id: 263462636,
          ts: 1606743005993,
          data: [
            { amount: 8, ts: 1606743005993, id: 2634626360000, price: 1969.99, direction: 'buy' },
            { amount: 20, ts: 1606743005993, id: 2634626360001, price: 1970, direction: 'buy' }
          ]
        }
      },
      {
        ch: 'market.ETH-USDT-210521-P-3000.depth.size_150.high_freq',
        tick: {
          asks: [
            [106, 74],

            [239.94, 3613]
          ],
          bids: [[51, 5]],
          ch: 'market.ETH-USDT-210521-P-3000.depth.size_150.high_freq',
          event: 'snapshot',
          id: 769970495,
          mrid: 769970495,
          ts: 1621295988496,
          version: 107218
        },
        ts: 1621295988498
      },
      {
        ch: 'market.BTC-USDT-210625-C-87000.depth.size_150.high_freq',
        tick: {
          asks: [[4116.94, 578]],
          bids: [],
          ch: 'market.BTC-USDT-210625-C-87000.depth.size_150.high_freq',
          event: 'update',
          id: 769971704,
          mrid: 769971704,
          ts: 1621296059496,
          version: 1736113
        },
        ts: 1621296059498
      },
      {
        ch: 'market.BTC-USDT-210521-C-42000.open_interest',
        generated: true,
        data: [
          {
            volume: 684.0,
            amount: 0.684,
            symbol: 'BTC',
            contract_type: 'this_week',
            contract_code: 'BTC-USDT-210521-P-42000',
            trade_partition: 'USDT',
            trade_amount: 0.792,
            trade_volume: 792,
            trade_turnover: 3237.37806
          }
        ],
        ts: 1621296002336
      },
      {
        ch: 'market.BTC-USDT.option_index',
        generated: true,
        data: { symbol: 'BTC-USDT', index_price: 43501.21, index_ts: 1621295997270 },
        ts: 1621296002825
      },
      {
        ch: 'market.BTC-USDT-210521-P-42000.option_market_index',
        generated: true,
        data: {
          contract_code: 'BTC-USDT-210521-P-42000',
          symbol: 'BTC',
          iv_last_price: 1.62902357,
          iv_ask_one: 1.64869787,
          iv_bid_one: 1.13185884,
          iv_mark_price: 1.39190675,
          delta: -0.3704996546766173,
          gamma: 0.00006528,
          theta: -327.85540508,
          vega: 15.70293917,
          ask_one: 2000,
          bid_one: 1189.49,
          last_price: 1968.83,
          mark_price: 1594.739777491571343067,
          trade_partition: 'USDT',
          contract_type: 'this_week',
          option_right_type: 'P'
        },
        ts: 1621296002820
      }
    ]

    const huobiDMOptionsMapper = createMapper('huobi-dm-options')

    for (const message of messages) {
      const mappedMessages = huobiDMOptionsMapper.map(message, new Date('2021-05-03T00:00:00.1309902Z'))
      snapshot(mappedMessages)
    }
  })

  test('map bybit messages', () => {
    const messages = [
      {
        success: true,
        ret_msg: '',
        conn_id: 'f428f979-3fd2-4b1e-aa12-f42ef3bc4a66',
        request: {
          op: 'subscribe',
          args: ['trade.BTCUSD']
        }
      },
      {
        topic: 'instrument_info.100ms.ETHUSD',
        type: 'snapshot',
        data: {
          id: 2,
          symbol: 'ETHUSD',
          last_price_e4: 1906500,
          last_tick_direction: 'MinusTick',
          prev_price_24h_e4: 1875000,
          price_24h_pcnt_e6: 16800,
          high_price_24h_e4: 1950000,
          low_price_24h_e4: 1864500,
          prev_price_1h_e4: 1915000,
          price_1h_pcnt_e6: -4438,
          mark_price_e4: 1905000,
          index_price_e4: 1904900,
          open_interest: 13793020,
          open_value_e8: 7302549080059,
          total_turnover_e8: 8510047221366513,
          turnover_24h_e8: 33613080478038,
          total_volume: 17203142911,
          volume_24h: 64058841,
          funding_rate_e6: 100,
          predicted_funding_rate_e6: 100,
          cross_seq: 311869653,
          created_at: '2019-01-25T09:12:06Z',
          updated_at: '2019-11-06T12:49:56Z',
          next_funding_time: '2019-11-06T16:00:00Z',
          countdown_hour: 4
        },
        cross_seq: 311872222,
        timestamp_e6: 1573044649041458
      },
      {
        topic: 'orderBookL2_25.BTCUSD',
        type: 'snapshot',
        data: [
          { price: '9353.50', symbol: 'BTCUSD', id: 93535000, side: 'Buy', size: 58486 },
          { price: '9366.00', symbol: 'BTCUSD', id: 93660000, side: 'Sell', size: 704729 }
        ],
        cross_seq: 794201904,
        timestamp_e6: 1573044648627110
      },
      {
        topic: 'orderBookL2_25.BTCUSD',
        type: 'delta',
        data: {
          delete: [],
          update: [{ price: '9367.00', symbol: 'BTCUSD', id: 93670000, side: 'Sell', size: 674462 }],
          insert: [],
          transactTimeE6: 0
        },
        cross_seq: 794201917,
        timestamp_e6: 1573044650028026
      },
      {
        topic: 'trade.BTCUSD',
        data: [
          {
            timestamp: '2019-11-06T12:50:52.000Z',
            symbol: 'BTCUSD',
            side: 'Buy',
            size: 6000,
            price: 9366,
            tick_direction: 'ZeroPlusTick',
            trade_id: '8c53dd53-2df5-563d-8e3b-e0dbba7c55a0',
            cross_seq: 794201989
          }
        ]
      },
      {
        topic: 'orderBookL2_25.XRPUSD',
        type: 'delta',
        data: {
          delete: [{ price: '0.3013', symbol: 'XRPUSD', id: 3013, side: 'Sell' }],
          update: [{ price: '0.3010', symbol: 'XRPUSD', id: 3010, side: 'Buy', size: 224986 }],
          insert: [{ price: '0.3038', symbol: 'XRPUSD', id: 3038, side: 'Sell', size: 41761 }],
          transactTimeE6: 0
        },
        cross_seq: 322932462,
        timestamp_e6: 1573045141027590
      },
      {
        topic: 'instrument_info.100ms.EOSUSD',
        type: 'delta',
        data: {
          delete: [],
          update: [
            {
              id: 4,
              symbol: 'EOSUSD',
              last_tick_direction: 'ZeroMinusTick',
              total_turnover_e8: 220614611978549345,
              turnover_24h_e8: 1804511683074981,
              total_volume: 8223153999,
              volume_24h: 65324494,
              cross_seq: 344634644,
              created_at: '2018-10-17T11:53:15Z',
              updated_at: '2019-11-06T12:59:58Z'
            }
          ],
          insert: []
        },
        cross_seq: 344634644,
        timestamp_e6: 1573045198449619
      },
      {
        topic: 'instrument_info.100ms.BTCUSD',
        type: 'delta',
        data: {
          delete: [],
          update: [
            {
              id: 1,
              symbol: 'BTCUSD',
              last_price_e4: 92915000,
              last_tick_direction: 'PlusTick',
              price_24h_pcnt_e6: -13222,
              price_1h_pcnt_e6: -2201,
              total_turnover_e8: 1264996883399380,
              turnover_24h_e8: 4918593756702,
              total_volume: 118238483891,
              volume_24h: 459925565,
              cross_seq: 795142862,
              created_at: '2018-11-14T16:33:26Z',
              updated_at: '2019-11-06T20:03:01Z'
            }
          ],
          insert: []
        },
        cross_seq: 795142862,
        timestamp_e6: 1573070581891131
      },
      {
        topic: 'orderBook_200.100ms.EOSUSD',
        type: 'delta',
        data: {
          delete: [],
          update: [
            { price: '4.159', symbol: 'EOSUSD', id: 41590, side: 'Sell', size: 94085 },
            { price: '4.136', symbol: 'EOSUSD', id: 41360, side: 'Buy', size: 112459 }
          ],
          insert: [],
          transactTimeE6: 0
        },
        cross_seq: 534365684,
        timestamp_e6: 1580515259599816
      },
      {
        topic: 'orderBookL2_25.BTCUSDT',
        type: 'delta',
        data: { delete: [], update: [{ price: '9452.50', symbol: 'BTCUSDT', id: '94525000', side: 'Sell', size: 9.95 }], insert: [] },
        cross_seq: '177025198',
        timestamp_e6: '1590683460293107'
      },
      {
        topic: 'trade.BTCUSDT',
        data: [
          {
            symbol: 'BTCUSDT',
            tick_direction: 'MinusTick',
            price: '9452.00',
            size: 0.001,
            timestamp: '2020-05-28T16:31:02.000Z',
            trade_time_ms: '1590683462124',
            side: 'Sell',
            trade_id: 'bfbbb893-0971-5733-8eb2-aab164d0a552'
          }
        ]
      },
      {
        topic: 'instrument_info.100ms.BTCUSDT',
        type: 'delta',
        data: {
          update: [
            {
              id: 1,
              symbol: 'BTCUSDT',
              index_price_e4: '94496200',
              cross_seq: '177025335',
              created_at: '1970-01-01T00:00:00.000Z',
              updated_at: '2020-05-28T16:31:02.000Z'
            }
          ]
        },
        cross_seq: '177025391',
        timestamp_e6: '1590683462401579'
      },
      {
        topic: 'trade.ETHUSD',
        data: [
          {
            trade_time_ms: 1590683463041,
            timestamp: '2020-05-28T16:31:03.000Z',
            symbol: 'ETHUSD',
            side: 'Buy',
            size: 1,
            price: 215.15,
            tick_direction: 'PlusTick',
            trade_id: '52079383-86f0-52bf-ab1f-f943a34a8aeb',
            cross_seq: 736789193
          }
        ]
      },
      {
        topic: 'orderBookL2_25.XRPUSD',
        type: 'delta',
        data: {
          delete: [],
          update: [{ price: '0.1984', symbol: 'XRPUSD', id: 1984, side: 'Sell', size: 183205 }],
          insert: [],
          transactTimeE6: 0
        },
        cross_seq: 584609909,
        timestamp_e6: 1590683463122042
      },
      {
        topic: 'trade.BTCUSDT',
        data: [
          {
            symbol: 'BTCUSDT',
            tick_direction: 'PlusTick',
            price: '9452.00',
            size: 0.001,
            timestamp: '2020-05-28T16:31:21.000Z',
            trade_time_ms: '1590683481987',
            side: 'Buy',
            trade_id: 'b79bae67-1526-5ee6-adee-cf88e8a691a6'
          }
        ]
      },
      {
        topic: 'orderBookL2_25.BTCUSDT',
        type: 'snapshot',
        data: {
          order_book: [{ price: '9483.00', symbol: 'BTCUSDT', id: '94830000', side: 'Sell', size: 9.16 }]
        },
        cross_seq: '176990958',
        timestamp_e6: '1590682503852140'
      },
      {
        topic: 'orderBookL2_25.BTCUSD',
        type: 'snapshot',
        data: [{ price: '9462.50', symbol: 'BTCUSD', id: 94625000, side: 'Buy', size: 35140 }],
        cross_seq: 1628388493,
        timestamp_e6: 1590682503318949
      },

      {
        topic: 'orderBookL2_25.BTCUSD',
        type: 'delta',
        data: {
          delete: [],
          update: [
            { price: '9465.50', symbol: 'BTCUSD', id: 94655000, side: 'Buy', size: 101535 },
            { price: '9480.50', symbol: 'BTCUSD', id: 94805000, side: 'Sell', size: 121205 },
            { price: '9467.50', symbol: 'BTCUSD', id: 94675000, side: 'Buy', size: 46177 }
          ],
          insert: [],
          transactTimeE6: 0
        },
        cross_seq: 1628388501,
        timestamp_e6: 1590682504061720
      },
      {
        topic: 'orderBookL2_25.BTCUSD',
        type: 'delta',
        data: {
          delete: [],
          update: [{ price: '9474.50', symbol: 'BTCUSD', id: 94745000, side: 'Buy', size: 214147 }],
          insert: [],
          transactTimeE6: 0
        },
        cross_seq: 1628388509,
        timestamp_e6: 1590682504459494
      },
      {
        topic: 'orderBookL2_25.BTCUSDT',
        type: 'delta',
        data: {
          delete: [],
          update: [
            { price: '9472.50', symbol: 'BTCUSDT', id: '94725000', side: 'Buy', size: 22.390999 },
            { price: '9466.00', symbol: 'BTCUSDT', id: '94660000', side: 'Buy', size: 2.17 },
            { price: '9469.50', symbol: 'BTCUSDT', id: '94695000', side: 'Buy', size: 3.331 }
          ],
          insert: []
        },
        cross_seq: '176991944',
        timestamp_e6: '1590682528033099'
      },
      {
        topic: 'orderBook_200.100ms.BTCUSDT',
        type: 'delta',
        data: {
          delete: [],
          update: [
            { price: '9472.50', symbol: 'BTCUSDT', id: '94725000', side: 'Buy', size: 22.390999 },
            { price: '9466.00', symbol: 'BTCUSDT', id: '94660000', side: 'Buy', size: 2.17 },
            { price: '9469.50', symbol: 'BTCUSDT', id: '94695000', side: 'Buy', size: 3.331 }
          ],
          insert: []
        },
        cross_seq: '176991944',
        timestamp_e6: '1590682528035169'
      },
      {
        topic: 'instrument_info.100ms.BTCUSDT',
        type: 'snapshot',
        data: {
          id: 1,
          symbol: 'BTCUSDT',
          last_price_e4: '94695000',
          last_tick_direction: 'PlusTick',
          prev_price_24h_e4: '91615000',
          price_24h_pcnt_e6: '33618',
          high_price_24h_e4: '95330000',
          low_price_24h_e4: '90515000',
          prev_price_1h_e4: '94395000',
          price_1h_pcnt_e6: '3178',
          mark_price_e4: '94751300',
          index_price_e4: '94739400',
          open_interest_e8: '447123000000',
          total_turnover_e8: '942044488647300000',
          turnover_24h_e8: '10388254798149995',
          total_volume_e8: '115158480000000',
          volume_24h_e8: '1118447100000',
          funding_rate_e6: '93',
          predicted_funding_rate_e6: '100',
          cross_seq: '176990247',
          created_at: '1970-01-01T00:00:00.000Z',
          updated_at: '2020-05-28T16:14:34.000Z'
        },
        cross_seq: '176990933',
        timestamp_e6: '1590682502904608'
      }
    ]

    let bybit = createMapper('bybit', new Date('2019-12-23'))

    for (const message of messages) {
      const mappedMessages = bybit.map(message, new Date('2019-12-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }

    bybit = createMapper('bybit', new Date('2019-12-24'))

    const messagesIncludingOrderBook200 = [
      {
        topic: 'orderBookL2_25.BTCUSD',
        type: 'delta',
        data: {
          delete: [],
          update: [{ price: '9360.00', symbol: 'BTCUSD', id: 93600000, side: 'Sell', size: 43624 }],
          insert: [],
          transactTimeE6: 0
        },
        cross_seq: 1116030773,
        timestamp_e6: 1580515259707361
      },
      {
        topic: 'orderBook_200.100ms.BTCUSD',
        type: 'delta',
        data: {
          delete: [],
          update: [{ price: '9352.50', symbol: 'BTCUSD', id: 93525000, side: 'Sell', size: 238589 }],
          insert: [],
          transactTimeE6: 0
        },
        cross_seq: 1116030776,
        timestamp_e6: 1580515259758557
      },
      {
        topic: 'liquidation.BTCUSD',
        generated: true,
        data: [{ id: 3422858, qty: 836, side: 'Sell', time: 1608280339753, symbol: 'BTCUSD', price: 23216 }]
      },
      {
        topic: 'instrument_info.100ms.BTCUSDM21',
        type: 'delta',
        data: {
          delete: [],
          update: [
            {
              id: 1,
              symbol: 'BTCUSDM21',
              symbol_name: 'BTCUSD0625',
              symbol_year: 2021,
              contract_type: 'InverseFutures',
              coin: 'BTC',
              quote_symbol: 'BTCUSD',
              mode: 'MergedSingle',
              start_trading_time_e9: 1615449600000000000,
              time_to_settle: 9140100,
              settle_time_e9: 1624608000000000000,
              mark_price_e4: 608243538,
              index_price_e4: 565850800,
              fair_basis_e8: 429342000000,
              fair_basis_rate_e8: 7586575,
              basis_in_year_e8: 26118474,
              cross_seq: 7182433
            }
          ],
          insert: []
        },
        cross_seq: 7182693,
        timestamp_e6: 1615467900200258
      },
      {
        topic: 'instrument_info.100ms.LINKUSDT',
        type: 'delta',
        data: {
          update: [
            {
              id: 5,
              symbol: 'LINKUSDT',
              mark_price_e4: '297710',
              index_price_e4: '297530',
              cross_seq: '1575602495',
              created_at: '1970-01-01T00:00:00.000Z',
              updated_at: '2021-03-11T13:04:49.000Z'
            }
          ]
        },
        cross_seq: '1575604210',
        timestamp_e6: '1615467899958860'
      },
      {
        topic: 'instrument_info.100ms.ETHUSDU21',
        type: 'delta',
        data: {
          delete: [],
          update: [
            {
              id: 4,
              symbol: 'ETHUSDU21',
              symbol_name: 'ETHUSD0924',
              symbol_year: 2021,
              contract_type: 'InverseFutures',
              coin: 'ETH',
              quote_symbol: 'ETHUSD',
              mode: 'MergedSingle',
              start_trading_time_e9: 1621839600000000000,
              time_to_settle: 1843200,
              settle_time_e9: 1632470400000000000,
              bid1_price_e4: 38213500,
              bid1_price: '3821.35',
              ask1_price_e4: 38214000,
              ask1_price: '3821.40',
              mark_price_e4: 38216700,
              mark_price: '3821.67',
              expect_price: '0.00',
              cross_seq: 5645795973
            }
          ],
          insert: []
        },
        cross_seq: 5645798595,
        timestamp_e6: 1630627199958670
      },

      {
        topic: 'liquidation.BTCUSD',
        generated: true,
        data: [
          { id: 10759329, qty: 1257079, side: 'Buy', time: 1632123292903, symbol: 'BTCUSD', price: 44662.5 },
          { id: 10759323, qty: 2314, side: 'Buy', time: 1632123294901, symbol: 'BTCUSD', price: 44593 },
          { id: 10759328, qty: 650, side: 'Buy', time: 1632123294908, symbol: 'BTCUSD', price: 44598 }
        ]
      },

      {
        topic: 'liquidation.ETHUSD',
        data: {
          symbol: 'ETHUSD',
          side: 'Sell',
          price: '3384.15',
          qty: '3655',
          time: 1631608881954
        }
      },
      { topic: 'liquidation.BTCUSD', data: { symbol: 'BTCUSD', side: 'Sell', price: '45171.00', qty: '2329', time: 1632123949005 } },
      { topic: 'liquidation.BTCUSDT', data: { symbol: 'BTCUSDT', side: 'Sell', price: '45212.50', qty: '0.009', time: 1632123952732 } },
      {
        topic: 'instrument_info.100ms.XLMUSDT',
        type: 'delta',
        data: {
          update: [
            {
              id: 21,
              symbol: 'XLMUSDT',
              last_price_e4: '28765',
              last_price: '0.28765',
              price_24h_pcnt_e6: '68139',
              price_1h_pcnt_e6: '4539',
              total_turnover_e8: '125642016505120000',
              turnover_24h_e8: '894268603420001',
              total_volume_e8: '374847497700000000',
              volume_24h_e8: '3145533600000000',
              cross_seq: '9611371383',
              created_at: '2021-08-17T07:23:14.000Z',
              updated_at: '2022-01-13T08:38:52.000Z',
              next_funding_time: '1970-01-01T00:00:00Z',
              count_down_hour: '-456127',
              ask1_price_e4: '28765',
              ask1_price: '0.28765'
            }
          ]
        },
        cross_seq: '9611371386',
        timestamp_e6: '1642063132602687'
      },
      {
        topic: 'orderBookL2_25.BTCPERP',
        type: 'snapshot',
        data: {
          orderBook: [{ price: '21039.00', symbol: 'BTCPERP', id: '210390000', side: 'Buy', size: 0.274 }]
        },
        crossSeq: '385207691',
        timestampE6: '1655804219680634'
      },
      {
        topic: 'orderBookL2_25.BTCPERP',
        type: 'delta',
        data: { delete: [], update: [{ price: '21203.00', symbol: 'BTCPERP', id: '212030000', side: 'Sell', size: 4.651 }], insert: [] },
        crossSeq: '385208816',
        timestampE6: '1655804279360632'
      },
      {
        topic: 'trade.BTCPERP',
        data: [
          {
            symbol: 'BTCPERP',
            tickDirection: 'PlusTick',
            price: '21213.00',
            size: 0.007,
            timestamp: '2022-06-21T09:36:58.000Z',
            tradeTimeMs: '1655804218524',
            side: 'Sell',
            tradeId: '7aad7741-f763-5f78-bf43-c38b29a40f67'
          }
        ]
      },
      {
        topic: 'instrument_info.100ms.BTCPERP',
        type: 'snapshot',
        data: {
          id: 1,
          symbol: 'BTCPERP',
          lastPriceE4: '212130000',
          lastPrice: '21213.00',
          lastTickDirection: 'PlusTick',
          prevPrice24hE4: '207180000',
          prevPrice24h: '20718.00',
          price24hPcntE6: '23892',
          highPrice24hE4: '214085000',
          highPrice24h: '21408.50',
          lowPrice24hE4: '198005000',
          lowPrice24h: '19800.50',
          prevPrice1hE4: '213315000',
          prevPrice1h: '21331.50',
          price1hPcntE6: '-5555',
          markPriceE4: '212094700',
          markPrice: '21209.47',
          indexPriceE4: '212247200',
          indexPrice: '21224.72',
          openInterestE8: '18317600000',
          totalTurnoverE8: '94568739311650000',
          turnover24hE8: '1375880657550000',
          totalVolumeE8: '2734659400000',
          volume24hE8: '66536799999',
          fundingRateE6: '-900',
          predictedFundingRateE6: '-614',
          crossSeq: '385207672',
          createdAt: '1970-01-01T00:00:00.000Z',
          updatedAt: '2022-06-21T09:36:58.000Z',
          nextFundingTime: '2022-06-21T16:00:00Z',
          countDownHour: '7',
          bid1PriceE4: '212130000',
          bid1Price: '21213.00',
          ask1PriceE4: '212135000',
          ask1Price: '21213.50'
        },
        crossSeq: '385207695',
        timestampE6: '1655804220916799'
      },
      {
        topic: 'instrument_info.100ms.BTCPERP',
        type: 'delta',
        data: {
          update: [
            {
              id: 1,
              symbol: 'BTCPERP',
              markPriceE4: '212094600',
              markPrice: '21209.46',
              crossSeq: '385207672',
              createdAt: '1970-01-01T00:00:00.000Z',
              updatedAt: '2022-06-21T09:36:58.000Z'
            }
          ]
        },
        crossSeq: '385207725',
        timestampE6: '1655804221013058'
      }
    ]

    for (const message of messagesIncludingOrderBook200) {
      const mappedMessages = bybit.map(message, new Date('2019-12-14T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }

    const messagesV5 = [
      {
        topic: 'publicTrade.BTCUSD',
        type: 'snapshot',
        ts: 1680673823566,
        data: [
          {
            T: 1680673823564,
            s: 'BTCUSD',
            S: 'Buy',
            v: '5823',
            p: '28560.50',
            L: 'PlusTick',
            i: '0cbf2330-952d-5d03-a462-4bf826c867af',
            BT: false
          },
          {
            T: 1680673823564,
            s: 'BTCUSD',
            S: 'Buy',
            v: '3',
            p: '28560.50',
            L: 'ZeroPlusTick',
            i: '912e56de-9ed6-5f4f-9421-f0ff5a42d84a',
            BT: false
          },
          {
            T: 1680673823564,
            s: 'BTCUSD',
            S: 'Buy',
            v: '5593',
            p: '28560.50',
            L: 'ZeroPlusTick',
            i: 'cb558b74-cf72-5157-b53b-93944db336ad',
            BT: false
          }
        ]
      },
      {
        topic: 'publicTrade.LTCUSDT',
        type: 'snapshot',
        ts: 1680688979985,
        data: [
          {
            T: 1680688979983,
            s: 'LTCUSDT',
            S: 'Buy',
            v: '0.4',
            p: '94.53',
            L: 'ZeroMinusTick',
            i: '4c7b6bdc-b4a3-5716-9c7b-bbe01dc7072f',
            BT: false
          }
        ]
      },
      {
        topic: 'orderbook.1.BTCUSDT',
        type: 'snapshot',
        ts: 1680673820717,
        data: { s: 'BTCUSDT', b: [['28552.00', '0.047']], a: [['28552.10', '25.433']], u: 7003305, seq: 50193540681 }
      },
      {
        topic: 'orderbook.1.BTCUSDT',
        type: 'delta',
        ts: 1680673821137,
        data: { s: 'BTCUSDT', b: [['28552.00', '0.012']], a: [], u: 7003306, seq: 50193543147 }
      },
      {
        topic: 'orderbook.50.BTCPERP',
        type: 'snapshot',
        ts: 1680673821591,
        data: {
          s: 'BTCPERP',
          b: [['28555.20', '0.597']],
          a: [['28555.30', '0.225']],
          u: 20683568,
          seq: 10916156551
        }
      },
      {
        topic: 'orderbook.50.BTCPERP',
        type: 'delta',
        ts: 1680673821651,
        data: { s: 'BTCPERP', b: [['28555.20', '0.677']], a: [['28555.30', '0.029']], u: 20683569, seq: 10916156553 }
      },
      {
        topic: 'tickers.BTCUSD',
        type: 'snapshot',
        data: {
          symbol: 'BTCUSD',
          tickDirection: 'MinusTick',
          price24hPcnt: '0.023362',
          lastPrice: '28560.00',
          prevPrice24h: '27908.00',
          highPrice24h: '28815.00',
          lowPrice24h: '27862.50',
          prevPrice1h: '28500.50',
          markPrice: '28560.00',
          indexPrice: '28566.94',
          openInterest: '449736676',
          openInterestValue: '15747.08',
          turnover24h: '23389.1894',
          volume24h: '661543991',
          nextFundingTime: '1680681600000',
          fundingRate: '0.0001',
          bid1Price: '28560.00',
          bid1Size: '340549',
          ask1Price: '28560.50',
          ask1Size: '70817'
        },
        cs: 20856433578,
        ts: 1680673822577
      },
      {
        topic: 'tickers.BTCUSD',
        type: 'delta',
        data: {
          symbol: 'BTCUSD',
          price24hPcnt: '0.023362',
          openInterest: '449736674',
          fundingRate: '0.0001',
          bid1Price: '28560.00',
          bid1Size: '340549',
          ask1Price: '28560.50',
          ask1Size: '70817'
        },
        cs: 20856433603,
        ts: 1680673822776
      },
      {
        topic: 'tickers.BTCUSDU23',
        type: 'snapshot',
        data: {
          symbol: 'BTCUSDU23',
          tickDirection: 'MinusTick',
          price24hPcnt: '0.023231',
          lastPrice: '29026.00',
          prevPrice24h: '28367.00',
          highPrice24h: '29253.00',
          lowPrice24h: '28350.00',
          prevPrice1h: '28947.50',
          markPrice: '29023.60',
          indexPrice: '28566.94',
          openInterest: '4547176',
          openInterestValue: '156.67',
          turnover24h: '279.6816',
          volume24h: '8041559',
          deliveryTime: '2023-09-29T08:00:00Z',
          basisRate: '0.01600486',
          deliveryFeeRate: '0.0005',
          predictedDeliveryPrice: '0.00',
          basis: '459.06',
          nextFundingTime: '',
          fundingRate: '',
          bid1Price: '29025.00',
          bid1Size: '3100',
          ask1Price: '29027.00',
          ask1Size: '3095'
        },
        cs: 12321470232,
        ts: 1680673822099
      },
      {
        topic: 'tickers.BTCUSDU23',
        type: 'delta',
        data: {
          symbol: 'BTCUSDU23',
          price24hPcnt: '0.023231',
          bid1Price: '29025.00',
          bid1Size: '3100',
          ask1Price: '29027.00',
          ask1Size: '3095',
          basisRate: '0.01603111',
          deliveryFeeRate: '0.0005'
        },
        cs: 12321470236,
        ts: 1680673822199
      },
      {
        topic: 'tickers.BTCUSDT',
        type: 'snapshot',
        data: {
          symbol: 'BTCUSDT',
          tickDirection: 'ZeroMinusTick',
          price24hPcnt: '0.023333',
          lastPrice: '28550.70',
          prevPrice24h: '27899.70',
          highPrice24h: '28797.10',
          lowPrice24h: '27842.80',
          prevPrice1h: '28474.70',
          markPrice: '28552.81',
          indexPrice: '28562.25',
          openInterest: '52774.528',
          openInterestValue: '1506861070.82',
          turnover24h: '4273027716.4294',
          volume24h: '151185.5160',
          nextFundingTime: '1680681600000',
          fundingRate: '0.0001',
          bid1Price: '28550.70',
          bid1Size: '2.049',
          ask1Price: '28550.80',
          ask1Size: '15.328'
        },
        cs: 50193544280,
        ts: 1680673821770
      },
      {
        data: {
          price: '0.03803',
          side: 'Buy',
          size: '1637',
          symbol: 'GALAUSDT',
          updatedTime: 1673251091822
        },
        topic: 'liquidation.GALAUSDT',
        ts: 1673251091822,
        type: 'snapshot'
      },
      {
        topic: 'liquidation.XRPUSD',
        type: 'snapshot',
        ts: 1680673944093,
        data: { updatedTime: 1680673944093, symbol: 'XRPUSD', side: 'Sell', size: '6949', price: '0.5149' }
      },
      {
        topic: 'orderbook.1.BTCUSDT',
        type: 'delta',
        ts: 1682092584425,
        data: {
          s: 'BTCUSDT',
          b: [
            ['27994.60', '0'],
            ['27991.70', '0.777']
          ],
          a: [
            ['27994.40', '0.058'],
            ['27994.80', '0']
          ],
          u: 1188472,
          seq: 11155892580
        }
      },
      {
        topic: 'allLiquidation.PIPPINUSDT',
        type: 'snapshot',
        ts: 1740480207578,
        data: [{ T: 1740480207110, s: 'PIPPINUSDT', S: 'Sell', v: '2846', p: '0.02456' }]
      }
    ]

    bybit = createMapper('bybit', new Date('2023-04-05'))

    for (const message of messagesV5) {
      const mappedMessages = bybit.map(message, new Date('2023-04-05'))
      snapshot(mappedMessages)
    }

    const messagesAllLiquidation = [
      {
        topic: 'allLiquidation.PIPPINUSDT',
        type: 'snapshot',
        ts: 1740480207578,
        data: [{ T: 1740480207110, s: 'PIPPINUSDT', S: 'Sell', v: '2846', p: '0.02456' }]
      }
    ]
    bybit = createMapper('bybit', new Date('2025-02-26'))

    for (const message of messagesAllLiquidation) {
      const mappedMessages = bybit.map(message, new Date('2025-02-26'))
      snapshot(mappedMessages)
    }
  })

  test('map bybit-spread messages', () => {
    const bybit = createMapper('bybit-spread')
    // Recorded 2026-10-06: a subscription response, a book snapshot and delta, a ticker and a trade.
    const messages: [string, any][] = [
      [
        '2026-10-06T11:04:34.0959816Z',
        {
          success: true,
          conn_id: 'dat42tru7geqm1secqg0-14udb',
          data: {
            failTopics: [],
            successTopics: [
              'orderbook.25.ETHUSDT-27NOV26_ETHUSDT-09OCT26',
              'orderbook.25.ETHUSDT-25DEC26_ETHUSDT-09OCT26',
              'orderbook.25.ETHUSDT-09OCT26_ETHUSDT',
              'orderbook.25.SOLUSDT-30OCT26_SOLUSDT-09OCT26',
              'orderbook.25.ETHUSDT-09OCT26_ETH/USDT',
              'orderbook.25.ETHUSDT-25JUN27_ETHUSDT-09OCT26',
              'orderbook.25.BTCUSDT-16OCT26_BTC/USDT',
              'orderbook.25.SOLUSDT-09OCT26_SOLUSDT',
              'orderbook.25.ETHUSDT-30OCT26_ETHUSDT-09OCT26',
              'orderbook.25.ETHUSDT-26MAR27_ETHUSDT-09OCT26'
            ]
          },
          type: 'COMMAND_RESP'
        }
      ],
      [
        '2026-10-06T11:04:34.0959825Z',
        {
          topic: 'orderbook.25.ETHUSDT-26MAR27_ETH/USDT',
          ts: 1791284673255,
          type: 'snapshot',
          data: {
            s: 'ETHUSDT-26MAR27_ETH/USDT',
            b: [
              ['53.43', '0.36'],
              ['52.79', '0.36']
            ],
            a: [
              ['54.45', '0.36'],
              ['55.10', '0.36']
            ],
            u: 2182117,
            seq: 3301568851
          },
          cts: 1791284596160
        }
      ],
      [
        '2026-10-06T11:04:34.1557176Z',
        {
          topic: 'tickers.ETHUSDT-26MAR27_ETH/USDT',
          ts: 1791284673189,
          type: 'snapshot',
          data: {
            symbol: 'ETHUSDT-26MAR27_ETH/USDT',
            bidPrice: '53.43',
            bidSize: '0.36',
            askPrice: '54.45',
            askSize: '0.36',
            lastPrice: '54.32',
            highPrice24h: '55.3',
            lowPrice24h: '53.82',
            prevPrice24h: '54.34',
            volume24h: '20.65'
          }
        }
      ],
      [
        '2026-10-06T11:04:45.5326257Z',
        {
          topic: 'orderbook.25.ETHUSDT-26MAR27_ETH/USDT',
          ts: 1791284685495,
          type: 'delta',
          data: { s: 'ETHUSDT-26MAR27_ETH/USDT', b: [], a: [['100.00', '0.01']], u: 2182118, seq: 3301569330 },
          cts: 1791284685481
        }
      ],
      [
        '2026-10-06T12:09:15.2535641Z',
        {
          topic: 'publicTrade.BTCUSDT-26MAR27_BTC/USDT',
          ts: 1791288555216,
          type: 'snapshot',
          data: [
            {
              T: 1791288555215,
              s: 'BTCUSDT-26MAR27_BTC/USDT',
              S: 'Sell',
              v: '0.01',
              p: '2174.8',
              L: 'PlusTick',
              i: '33171062-e479-565a-b9ad-ab974b62171d',
              seq: 3301592836
            }
          ]
        }
      ]
    ]
    for (const [localTimestamp, message] of messages) {
      snapshot(bybit.map(message, new Date(localTimestamp)))
    }
  })

  test('map bybit-options messages', () => {
    const messages = [
      {
        id: 'publicTrade.BTC-3414637898-1680652922102',
        topic: 'publicTrade.BTC',
        ts: 1680652922102,
        data: [
          {
            p: '985',
            v: '0.01',
            i: '0404c393-8419-5bac-95c3-5fea28404754',
            T: 1680652922081,
            BT: false,
            s: 'BTC-28APR23-29500-C',
            S: 'Sell'
          }
        ],
        type: 'snapshot'
      },
      {
        id: 'orderbook.25.BTC-30JUN23-45000-P-3032585156-1680652790918',
        topic: 'orderbook.25.BTC-30JUN23-45000-P',
        ts: 1680652790918,
        data: { s: 'BTC-30JUN23-45000-P', b: [], a: [], u: 0 },
        type: 'snapshot'
      },
      {
        id: 'orderbook.25.SOL-28APR23-30-C-3360274030-1680652786355',
        topic: 'orderbook.25.SOL-28APR23-30-C',
        ts: 1680652786355,
        data: {
          s: 'SOL-28APR23-30-C',
          b: [['0.01', '50']],
          a: [['1.74', '46']],
          u: 24641
        },
        type: 'snapshot'
      },
      {
        id: 'orderbook.25.SOL-28APR23-30-C-3360275694-1680652799661',
        topic: 'orderbook.25.SOL-28APR23-30-C',
        ts: 1680652799661,
        data: {
          s: 'SOL-28APR23-30-C',
          b: [],
          a: [
            ['1.74', '0'],
            ['1.75', '46']
          ],
          u: 24642
        },
        type: 'delta'
      },
      {
        id: 'tickers.SOL-28APR23-24-C-3414625745-1680652810254',
        topic: 'tickers.SOL-28APR23-24-C',
        ts: 1680652810254,
        data: {
          symbol: 'SOL-28APR23-24-C',
          bidPrice: '0.34',
          bidSize: '10',
          bidIv: '0.6004',
          askPrice: '3.11',
          askSize: '51',
          askIv: '2.0007',
          lastPrice: '1.6',
          highPrice24h: '1.6',
          lowPrice24h: '1.6',
          markPrice: '1.99054639',
          indexPrice: '20.93',
          markPriceIv: '1.4674',
          underlyingPrice: '20.93',
          openInterest: '20',
          turnover24h: '211.8',
          volume24h: '10',
          totalVolume: '20',
          totalTurnover: '421',
          delta: '0.42723543',
          gamma: '0.0505193',
          vega: '0.02075941',
          theta: '-0.06527514',
          predictedDeliveryPrice: '0',
          change24h: '-0.11111112'
        },
        type: 'snapshot'
      },
      {
        id: 'tickers.ETH-30JUN23-200-P-3164908233-1680652859919',
        topic: 'tickers.ETH-30JUN23-200-P',
        ts: 1680652859919,
        data: {
          symbol: 'ETH-30JUN23-200-P',
          bidPrice: '0.1',
          bidSize: '5',
          bidIv: '1.4744',
          askPrice: '0',
          askSize: '0',
          askIv: '0',
          lastPrice: '1',
          highPrice24h: '0',
          lowPrice24h: '0',
          markPrice: '0.2548522',
          indexPrice: '1871.27',
          markPriceIv: '1.5991',
          underlyingPrice: '1886.16',
          openInterest: '231.5',
          turnover24h: '0',
          volume24h: '0',
          totalVolume: '232',
          totalTurnover: '362305',
          delta: '-0.00052953',
          gamma: '0.00000128',
          vega: '0.01719155',
          theta: '-0.0159208',
          predictedDeliveryPrice: '0',
          change24h: '0'
        },
        type: 'snapshot'
      }
    ]

    const mapper = createMapper('bybit-options', new Date('2023-04-05'))

    for (const message of messages) {
      const mappedMessages = mapper.map(message, new Date('2023-04-05'))
      snapshot(mappedMessages)
    }
  })

  test('map okcoin messages', () => {
    const messages = [
      {
        table: 'spot/depth',
        action: 'partial',
        data: [
          {
            instrument_id: 'BTC-USD',
            asks: [['7624.75', '0.0425', '1']],
            bids: [['766.0', '1.359', '1']],
            timestamp: '2019-11-22T00:00:01.547Z'
          }
        ]
      },
      { event: 'subscribe', channel: 'spot/ticker:LTC-USD' },
      {
        table: 'spot/ticker',
        data: [
          {
            last: '4.166',
            open_24h: '4.2',
            best_bid: '4.166',
            high_24h: '4.2',
            low_24h: '4.166',
            base_volume_24h: '14626.6263',
            quote_volume_24h: '60934.5251',
            best_ask: '5.51',
            instrument_id: 'ETC-USD',
            timestamp: '2019-11-21T23:59:04.392Z'
          }
        ]
      },
      {
        table: 'spot/depth',
        action: 'update',
        data: [
          {
            instrument_id: 'BTC-EUR',
            asks: [['6914.33', '0.5985', '1']],
            bids: [],
            timestamp: '2019-11-22T00:00:30.968Z',
            checksum: -1061607485
          }
        ]
      },
      {
        table: 'spot/trade',
        data: [
          { side: 'buy', trade_id: '459', price: '20.38', size: '0.1', instrument_id: 'DCR-USD', timestamp: '2019-11-09T07:53:40.478Z' }
        ]
      },
      {
        table: 'spot/trade',
        data: [
          { side: 'buy', trade_id: '460', price: '20.38', size: '0.1', instrument_id: 'DCR-USD', timestamp: '2019-11-09T07:53:40.479Z' }
        ]
      }
    ]
    const okcoin = createMapper('okcoin', new Date('2020-01-01'))

    for (const message of messages) {
      const mappedMessages = okcoin.map(message, new Date('2019-11-09T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map hitbtc messages', () => {
    const messages = [
      { jsonrpc: '2.0', result: true, id: 1 },
      {
        jsonrpc: '2.0',
        method: 'snapshotOrderbook',
        params: {
          ask: [{ price: '0.00000004255', size: '31400' }],
          bid: [{ price: '0.00000004245', size: '2200' }],
          symbol: 'BCNBTC',
          sequence: 1591130,
          timestamp: '2019-11-22T00:00:00.040Z'
        }
      },
      {
        jsonrpc: '2.0',
        method: 'updateOrderbook',
        params: {
          ask: [],
          bid: [
            { price: '0.000104487', size: '0' },
            { price: '0.000073314', size: '8865' }
          ],
          symbol: 'POAETH',
          sequence: 1702925,
          timestamp: '2019-11-22T00:00:40.148Z'
        }
      },
      {
        jsonrpc: '2.0',
        method: 'snapshotTrades',
        params: {
          data: [{ id: 712213931, price: '0.335590', quantity: '0.030', side: 'sell', timestamp: '2019-11-22T00:00:40.462Z' }],
          symbol: 'XMRETH'
        }
      },
      {
        jsonrpc: '2.0',
        method: 'updateTrades',
        params: {
          data: [{ id: 712213931, price: '0.335590', quantity: '0.030', side: 'sell', timestamp: '2019-11-22T00:00:40.462Z' }],
          symbol: 'XMRETH'
        }
      }
    ]
    const hitbtc = createMapper('hitbtc')

    for (const message of messages) {
      const mappedMessages = hitbtc.map(message, new Date('2019-12-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map phemex messages', () => {
    const messages = [
      {
        market24h: {
          close: 58820000,
          fundingRate: -39075,
          high: 62710000,
          indexPrice: 58981349,
          low: 58605000,
          markPrice: 58958348,
          open: 62640000,
          openInterest: 10113855,
          predFundingRate: -260708,
          symbol: 'BTCUSD',
          turnover: 3061842677702,
          volume: 186213143
        },
        timestamp: 1585526459199354689
      },
      {
        book: { asks: [], bids: [[58795000, 46385]] },
        depth: 30,
        sequence: 675453625,
        symbol: 'BTCUSD',
        timestamp: 1585526459126872850,
        type: 'incremental'
      },
      {
        book: {
          asks: [
            [14730, 62442],
            [14840, 7957]
          ],
          bids: [[14680, 64579]]
        },
        depth: 30,
        sequence: 208228196,
        symbol: 'XTZUSD',
        timestamp: 1585526458842641407,
        type: 'incremental'
      },
      { sequence: 251739378, symbol: 'LINKUSD', trades: [[1585526459381695957, 'Buy', 20210, 56]], type: 'incremental' },
      { sequence: 251739378, symbol: 'LINKUSD', trades: [[1585526459381695957, 'Buy', 20210, 56]], type: 'snapshot' },
      {
        book: {
          asks: [[58690000, 237505]],
          bids: [[58685000, 328758]]
        },
        depth: 30,
        sequence: 675440727,
        symbol: 'BTCUSD',
        timestamp: 1585526400543970299,
        type: 'snapshot'
      },
      {
        book: {
          asks: [],
          bids: [
            [954532000000, 8863300],
            [954528000000, 0]
          ]
        },
        depth: 30,
        sequence: 1067554850,
        symbol: 'sBTCUSDT',
        timestamp: 1591268221628126444,
        type: 'incremental'
      },
      { sequence: 1067555713, symbol: 'sETHUSDT', trades: [[1591268224163281134, 'Buy', 24025000000, 10576000]], type: 'incremental' },
      { sequence: 1067556417, symbol: 'sBTCUSDT', trades: [[1591268226414925245, 'Sell', 954488000000, 279100]], type: 'incremental' },
      { sequence: 615011372, symbol: 'LINKUSD', trades: [[1591268230652613373, 'Sell', 43780, 6]], type: 'incremental' },
      {
        depth: 0,
        orderbook_p: {
          asks: [['16548', '1.453']],
          bids: [
            ['16543.7', '0.825'],

            ['13244', '0.031'],
            ['10750', '0.005']
          ]
        },
        sequence: 80321058,
        symbol: 'BTCUSDT',
        timestamp: 1669198850490348246,
        type: 'snapshot'
      },
      {
        sequence: 79157171,
        symbol: 'BTCUSDT',
        trades_p: [[1669198793402790477, 'Buy', '16545.6', '0.7']],
        type: 'incremental'
      },
      {
        depth: 0,
        orderbook_p: {
          asks: [['16547.7', '1.138']],
          bids: []
        },
        sequence: 80321070,
        symbol: 'BTCUSDT',
        timestamp: 1669198853605814582,
        type: 'incremental'
      },
      {
        data: [
          [
            'SOLUSDT',
            '11.246',
            '13.41',
            '10.91',
            '13.029',
            '10445.82',
            '127687.14224',
            '0',
            '13.03062296',
            '13.03154351',
            '0.0001',
            '0.0001'
          ],

          [
            'BTCUSDT',
            '15713.1',
            '16626',
            '15685.7',
            '16545.6',
            '1374.476',
            '22296790.4579',
            '0',
            '16553.56998432',
            '16554.73942506',
            '0.0001',
            '0.0001'
          ]
        ],
        method: 'perp_market24h_pack_p.update',
        timestamp: 1669198855202180601,
        type: 'incremental'
      },
      { sequence: 80321106, symbol: 'XRPUSDT', trades_p: [[1669198857616162039, 'Buy', '0.3758', '244.65']], type: 'incremental' },
      {
        book: {
          asks: [[1238100, 11840000000]],
          bids: [[1238000, 10000000000]]
        },
        depth: 30,
        sequence: 23906375249,
        symbol: 'sOLUSDT',
        timestamp: 1772323195423084785,
        type: 'incremental'
      },
      { sequence: 23912236867, symbol: 'sOLUSDT', trades: [[1772323222771984119, 'Sell', 1228700, 41250000000]], type: 'incremental' },
      // Recorded, newest trade first. In the first one, a seller took two price levels at the same time.
      {
        sequence: 24409004343,
        symbol: 'BTCUSD',
        trades: [
          [1796133654000931896, 'Sell', 604611000, 970],
          [1796133654000931896, 'Sell', 604664000, 2122]
        ],
        type: 'incremental'
      },
      {
        dts: 1796133664146481571,
        mts: 1796133664145041018,
        sequence: 72766732840,
        symbol: 'BTCUSDT',
        trades_p: [
          [1796133664138569835, 'Sell', '60412.9', '1.391'],
          [1796133664125623106, 'Sell', '60414.8', '0.02']
        ],
        type: 'incremental'
      }
    ]
    const phemex = createMapper('phemex')

    for (const message of messages) {
      const mappedMessages = phemex.map(message, new Date('2019-12-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map gate-io messages', () => {
    const messages = [
      {
        method: 'trades.update',
        params: ['BTC_USDT', [{ id: 259066862, time: 1593561592.4327581, price: '9137.38', amount: '0.0047', type: 'buy' }]],
        id: null
      },
      {
        method: 'trades.update',
        params: [
          'BTC_USDT',
          [
            { id: 259066877, time: 1593561600.7751219, price: '9137.38', amount: '0.002736014', type: 'buy' },
            { id: 259066876, time: 1593561600.655988, price: '9137.38', amount: '0.0019152098', type: 'buy' }
          ]
        ],
        id: null
      },
      {
        method: 'ticker.update',
        params: [
          'CVC_USDT',
          {
            period: 86400,
            open: '0.0276',
            close: '0.0269',
            high: '0.0276',
            low: '0.0262',
            last: '0.0269',
            change: '-2.53',
            quoteVolume: '14765.07143428',
            baseVolume: '394.022772826982'
          }
        ],
        id: null
      },
      {
        method: 'depth.update',
        params: [
          true,
          {
            asks: [['10.95', '14.4232']],
            bids: [['10.53', '26.681457246']]
          },
          'BTG_USDT'
        ],
        id: null
      },
      {
        method: 'depth.update',
        params: [
          false,
          {
            bids: [
              ['0.01631', '1134158.88940972'],
              ['0.01625', '41254.93309']
            ]
          },
          'TRX_USDT'
        ],
        id: null
      },
      {
        method: 'depth.update',
        params: [
          true,
          {
            id: 9295517054,
            bids: [['17131', '0.0057']],
            asks: [['17132.2', '0.002']],
            current: 1669860182.101,
            update: 1669860182.101
          },
          'BTC_USDT'
        ],
        id: null,
        v: 3
      }
    ]

    let gateIOMapper = createMapper('gate-io', new Date('2023-04-20T00:00:00.2750543Z'))

    for (const message of messages) {
      const mappedMessages = gateIOMapper.map(message, new Date('2020-07-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }

    const v4Messages = [
      {
        time: 1682689046,
        time_ms: 1682689046133,
        channel: 'spot.trades',
        event: 'update',
        result: {
          id: 5541729598,
          create_time: 1682689046,
          create_time_ms: '1682689046123.0',
          side: 'buy',
          currency_pair: 'TLOS_BTC',
          amount: '89.238',
          price: '0.00000644'
        }
      },
      {
        time: 1682689046,
        time_ms: 1682689046142,
        channel: 'spot.book_ticker',
        event: 'update',
        result: { t: 1682689046131, u: 517377894, s: 'ETC_ETH', b: '0.010326', B: '0.001', a: '0.010366', A: '10' }
      },

      {
        channel: 'spot.order_book_update',
        event: 'snapshot',
        generated: true,
        symbol: 'BTC_USDT',
        result: {
          id: 13934528632,
          current: 1682689052257,
          update: 1682689052253,
          asks: [['29303', '0.0068']],
          bids: [['29302.9', '0.2483']]
        }
      },
      {
        time: 1682689045,
        time_ms: 1682689045562,
        channel: 'spot.order_book_update',
        event: 'update',
        result: {
          t: 1682689045398,
          e: 'depthUpdate',
          E: 1682689045,
          s: 'BTC_USDT',
          U: 13934528633,
          u: 13934528633,
          b: [['29291.4', '0.5124']],
          a: []
        }
      }
    ]

    gateIOMapper = createMapper('gate-io', new Date('2023-04-29T00:00:00.2750543Z'))

    for (const message of v4Messages) {
      const mappedMessages = gateIOMapper.map(message, new Date('2023-04-29T00:00:00.2750543Z'))
      snapshot(mappedMessages)
    }

    // Test GateIOV4OrderBookV2ChangeMapper for dates >= 2025-08-01
    const v4OrderBookV2Messages = [
      // Subscribe message (should be ignored)
      {
        time: 1754006400,
        time_ms: 1754006400138,
        conn_id: '06a3248d8f02479a',
        trace_id: '1dc9df8b7bf583c0d0e9e18079d504ec',
        channel: 'spot.obu',
        event: 'subscribe',
        payload: ['ob.MAF_USDT.400'],
        result: { status: 'success' },
        requestId: '1dc9df8b7bf583c0d0e9e18079d504ec'
      },
      // Full snapshot message
      {
        channel: 'spot.obu',
        result: {
          t: 1754006400261,
          full: true,
          s: 'ob.BTC_USDT.400',
          u: 25847113075,
          b: [
            ['115765.1', '0.337839'],
            ['115764.2', '0.005'],
            ['115763.3', '0.004365']
          ],
          a: [
            ['115765.2', '0.631155'],
            ['115765.9', '0.001534'],
            ['115769.4', '0.005014']
          ]
        },
        time_ms: 1754006400264,
        event: 'update'
      },
      // Incremental update message
      {
        channel: 'spot.obu',
        result: {
          t: 1754006460600,
          s: 'ob.BTC_USDT.400',
          u: 25847129996,
          U: 25847129970,
          b: [
            ['115576.7', '0.050772'],
            ['115275.2', '0.000039'],
            ['115717.7', '0'],
            ['115578.5', '0']
          ],
          a: [
            ['115731.3', '0.687304'],
            ['115733.8', '0.000864'],
            ['115745.7', '0.025922'],
            ['115742.9', '0'],
            ['115746.1', '0']
          ]
        },
        time_ms: 1754006460601,
        event: 'update'
      }
    ]

    gateIOMapper = createMapper('gate-io', new Date('2025-08-01T00:00:00.000Z'))

    for (const message of v4OrderBookV2Messages) {
      const mappedMessages = gateIOMapper.map(message, new Date('2025-08-01T00:00:00.000Z'))
      snapshot(mappedMessages)
    }
  })

  test('map gate-io-futures messages', () => {
    const messages = [
      {
        time: 1593561600,
        channel: 'futures.order_book',
        event: 'all',
        error: null,
        result: {
          contract: 'ZRX_USD',
          asks: [{ p: '0.3351', s: 108 }],
          bids: [{ p: '0.2728', s: 10 }]
        }
      },
      {
        time: 1593561604,
        channel: 'futures.order_book',
        event: 'update',
        error: null,
        result: [
          { p: '222.25', s: -390, c: 'BCH_USDT', id: 242207247 },
          { p: '222.25', s: 0, c: 'BCH_USDT', id: 242207248 }
        ]
      },
      {
        time: 1593561604,
        channel: 'futures.order_book',
        event: 'update',
        error: null,
        result: [{ p: '0.01643', s: 0, c: 'TRX_USDT', id: 62446928 }]
      },
      {
        time: 1593561606,
        channel: 'futures.order_book',
        event: 'update',
        error: null,
        result: [
          { p: '221.3', s: 12405, c: 'BCH_USD', id: 453347637 },
          { p: '223.35', s: -2500, c: 'BCH_USD', id: 453347638 }
        ]
      },
      {
        time: 1593561606,
        channel: 'futures.tickers',
        event: 'update',
        error: null,
        result: [
          {
            contract: 'ETC_USD',
            last: '5.67',
            change_percentage: '-1.31',
            funding_rate: '0.0001',
            mark_price: '5.735',
            index_price: '5.734',
            total_size: '46366',
            volume_24h: '2713',
            quanto_base_rate: '0.0006277',
            volume_24h_usd: '14051',
            volume_24h_btc: '1',
            funding_rate_indicative: '0.0001',
            volume_24h_quote: '14051',
            volume_24h_settle: '1',
            volume_24h_base: '2478'
          },
          {
            contract: 'ETC_USD',
            last: '5.67',
            change_percentage: '-1.31',
            funding_rate: '0.0001',
            mark_price: '5.735',
            index_price: '5.734',
            total_size: '46366',
            volume_24h: '2713',
            quanto_base_rate: '0.00062772',
            volume_24h_usd: '14051',
            volume_24h_btc: '1',
            funding_rate_indicative: '0.0001',
            volume_24h_quote: '14051',
            volume_24h_settle: '1',
            volume_24h_base: '2478'
          }
        ]
      },
      {
        time: 1593561616,
        channel: 'futures.trades',
        event: 'update',
        error: null,
        result: [{ size: 1, id: 31615, create_time: 1593561616, price: '217.2', contract: 'COMP_USDT' }]
      },
      {
        time: 1593561623,
        channel: 'futures.trades',
        event: 'update',
        error: null,
        result: [{ size: -22, id: 1696009, create_time: 1593561623, price: '225.5', contract: 'ETH_USDT' }]
      },
      { time: 1593561600, channel: 'futures.trades', event: 'subscribe', error: null, result: { status: 'success' } },
      { time: 1593561600, channel: 'futures.order_book', event: 'subscribe', error: null, result: { status: 'success' } },
      { time: 1593561600, channel: 'futures.tickers', event: 'subscribe', error: null, result: { status: 'success' } },
      {
        time: 1595376003,
        channel: 'futures.order_book',
        event: 'update',
        error: null,
        result: [
          { p: '4.2201', s: 117, c: 'HT_USDT', id: 139300729 },
          { p: '4.2907', s: -117, c: 'HT_USDT', id: 139300730 }
        ]
      },
      {
        time: 1595376005,
        channel: 'futures.order_book',
        event: 'all',
        error: null,
        result: {
          contract: 'XRP_USDT',
          asks: [{ p: '0.1996', s: 93 }],
          bids: [{ p: '0.1954', s: 17 }]
        }
      },

      {
        time: 1593600293,
        channel: 'futures.order_book',
        event: 'update',
        error: null,
        result: [
          { p: '227.2', s: 4884, c: 'ETH_USDT', id: 363072474 },
          { p: '227.2', s: 4881, c: 'ETH_USDT', id: 363072475 },
          { p: '227.2', s: 2440, c: 'ETH_USDT', id: 363072476 },
          { p: '227.2', s: 1155, c: 'ETH_USDT', id: 363072477 },
          { p: '227.2', s: 0, c: 'ETH_USDT', id: 363072478 },
          { p: '227.55', s: -4925, c: 'ETH_USDT', id: 363072479 }
        ]
      },
      {
        time: 1593600249,
        channel: 'futures.order_book',
        event: 'update',
        error: null,
        result: [
          { p: '223.75', s: 14, c: 'BCH_USDT', id: 242529117 },
          { p: '223.75', s: 0, c: 'BCH_USDT', id: 242529118 },
          { p: '223.7', s: 0, c: 'BCH_USDT', id: 242529119 },
          { p: '223.6', s: 0, c: 'BCH_USDT', id: 242529120 },
          { p: '223.6', s: -20, c: 'BCH_USDT', id: 242529121 },
          { p: '223.55', s: 15039, c: 'BCH_USDT', id: 242529122 },
          { p: '223.55', s: 15089, c: 'BCH_USDT', id: 242529123 }
        ]
      },
      {
        time: 1617952183,
        channel: 'futures.tickers',
        event: 'update',
        error: null,
        result: [
          [
            {
              contract: 'BSV_USDT',
              last: '244.9',
              change_percentage: '0.30',
              funding_rate: '0.000962',
              mark_price: '244.78',
              index_price: '244.75',
              total_size: '417015',
              volume_24h: '1327595',
              quanto_base_rate: '',
              funding_rate_indicative: '0.000216',
              volume_24h_quote: '3251280',
              volume_24h_settle: '3251280',
              volume_24h_base: '13275'
            }
          ]
        ]
      },
      {
        time: 1647501206,
        channel: 'futures.tickers',
        event: 'update',
        result: {
          contract: 'ETC_USD',
          last: '25.595',
          change_percentage: '0',
          total_size: '14',
          volume_24h: '0',
          volume_24h_base: '0',
          volume_24h_quote: '0',
          volume_24h_settle: '0',
          mark_price: '26.929',
          funding_rate: '0.0001',
          funding_rate_indicative: '0.0001',
          index_price: '26.9291',
          quanto_base_rate: '0.0006594',
          volume_24_usd: '0',
          volume_24_btc: '0'
        }
      },
      {
        id: null,
        time: 1648771200,
        channel: 'futures.book_ticker',
        event: 'update',
        error: null,
        result: { t: 1648771200080, u: 3502782378, s: 'BTC_USD', b: '45534.7', B: 2500, a: '45534.8', A: 15227 }
      },
      {
        id: null,
        time: 1648880663,
        channel: 'futures.book_ticker',
        event: 'update',
        error: null,
        result: { t: 0, u: 0, s: 'BSW_USDT', b: '', B: 0, a: '', A: 0 }
      },
      {
        time: 1614556850,
        channel: 'futures.trades',
        event: 'update',
        error: null,
        result: [
          { size: 1, id: 13654526, create_time: 1614556850, create_time_ms: 1614556850860, price: '45300', contract: 'BTC_USDT' },
          { size: 2000, id: 13654527, create_time: 1614556850, create_time_ms: 1614556850860, price: '45300', contract: 'BTC_USDT' },
          { size: 999, id: 13654528, create_time: 1614556850, create_time_ms: 1614556850860, price: '45300', contract: 'BTC_USDT' }
        ]
      },
      {
        time: 1680307560,
        channel: 'futures.order_book',
        event: 'all',
        result: {
          t: 1680307560929,
          id: 35064314497,
          contract: 'BTC_USDT',
          asks: [{ p: '28455.9', s: 19415 }],
          bids: [{ p: '28455.8', s: 29510 }]
        }
      },
      {
        time: 1677629168,
        time_ms: 1677629168840,
        channel: 'futures.tickers',
        event: 'update',
        result: [
          {
            contract: 'BTC_USDT',
            last: '23160.2',
            change_percentage: '-1.3224',
            total_size: '153482780',
            volume_24h: '155496714',
            volume_24h_base: '15549',
            volume_24h_quote: '360157621',
            volume_24h_settle: '360157621',
            mark_price: '23175.64',
            funding_rate: '0.0001',
            funding_rate_indicative: '0.0001',
            index_price: '23173.35',
            quanto_base_rate: '',
            low_24h: '23018.3',
            high_24h: '23589.2'
          }
        ]
      },
      {
        time: 1683303594,
        time_ms: 1683303594244,
        channel: 'futures.order_book',
        event: 'all',
        result: { asks: [], bids: [], contract: 'ALICE_USDT', id: 0, t: 0 }
      }
    ]
    const gateIOFuturesMapper = createMapper('gate-io-futures', new Date('2020-07-01T00:00:00Z'))

    for (const message of messages) {
      const mappedMessages = gateIOFuturesMapper.map(message, new Date('2020-07-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }

    // Gate.io switched to current-period funding on 2022-08-08 08:00 UTC; afterwards funding_rate_indicative repeats funding_rate.
    const beforeSwitchMapper = createMapper('gate-io-futures', new Date('2022-08-08T07:59:00Z'))
    snapshot(
      beforeSwitchMapper.map(
        {
          id: null,
          time: 1659945540,
          channel: 'futures.tickers',
          event: 'update',
          error: null,
          result: [
            {
              contract: 'SOL_USDT',
              last: '42.6508',
              change_percentage: '6.78',
              funding_rate: '0.0001',
              mark_price: '42.6852',
              index_price: '42.6852',
              total_size: '90803',
              volume_24h: '305753',
              quanto_base_rate: '',
              low_24h: '39.6705',
              high_24h: '42.7585',
              funding_rate_indicative: '-0.000147',
              volume_24h_quote: '13040610',
              volume_24h_settle: '13040610',
              volume_24h_base: '305753'
            }
          ]
        },
        new Date('2022-08-08T07:59:00.3264161Z')
      )
    )

    const afterSwitchMapper = createMapper('gate-io-futures', new Date('2022-08-08T08:00:00Z'))
    snapshot(
      afterSwitchMapper.map(
        {
          id: null,
          time: 1659947400,
          channel: 'futures.tickers',
          event: 'update',
          error: null,
          result: [
            {
              contract: 'SOL_USDT',
              last: '42.6795',
              change_percentage: '7.18',
              funding_rate: '-0.000075',
              mark_price: '42.7312',
              index_price: '42.7332',
              total_size: '89903',
              volume_24h: '310451',
              quanto_base_rate: '',
              low_24h: '39.6743',
              high_24h: '42.76',
              funding_rate_indicative: '-0.000075',
              volume_24h_quote: '13249893',
              volume_24h_settle: '13249893',
              volume_24h_base: '310451'
            }
          ]
        },
        new Date('2022-08-08T08:30:00.3407993Z')
      )
    )
  })

  test('map gate-io-futures decimal size messages', () => {
    const gateIOFuturesMapper = createMapper('gate-io-futures', new Date('2026-03-25T00:00:00Z'))
    const localTimestamp = new Date('2026-03-25T12:53:00.000Z')

    const tradeMessages = Array.from(
      gateIOFuturesMapper.map(
        {
          time: 1774443183,
          channel: 'futures.trades',
          event: 'update',
          result: [{ size: '-0.25', id: 1, create_time: 1774443183, create_time_ms: 1774443183399, price: '2171.44', contract: 'ETH_USDT' }]
        },
        localTimestamp
      )
    )

    snapshot(tradeMessages)

    const bookTickerMessages = Array.from(
      gateIOFuturesMapper.map(
        {
          id: null,
          time: 1774443214,
          channel: 'futures.book_ticker',
          event: 'update',
          error: null,
          result: { t: 1774443214909, u: 92738902534, s: 'ETH_USDT', b: '2172.82', B: '0', a: '2172.85', A: '1053.5' }
        },
        localTimestamp
      )
    )

    snapshot(bookTickerMessages)

    const bookChangeMessages = Array.from(
      gateIOFuturesMapper.map(
        {
          time: 1774443214,
          channel: 'futures.order_book',
          event: 'all',
          result: {
            t: 1774443214909,
            contract: 'ETH_USDT',
            asks: [{ p: '2172.85', s: '1053.5' }],
            bids: [{ p: '2172.82', s: '0.25' }]
          }
        },
        localTimestamp
      )
    )

    snapshot(bookChangeMessages)
  })

  test('Gate normalizes only the selected book channel when legacy and OBU messages coexist', (t) => {
    const previous = process.env.__NO_REAL_TIME__
    process.env.__NO_REAL_TIME__ = '1'
    t.after(() => {
      if (previous === undefined) delete process.env.__NO_REAL_TIME__
      else process.env.__NO_REAL_TIME__ = previous
    })

    const timestamp = Date.parse('2026-10-21T00:00:00Z')
    const messages = [
      {
        channel: 'futures.order_book',
        event: 'all',
        result: {
          t: timestamp,
          contract: 'BTC_USDT',
          bids: [{ p: '100', s: '1' }],
          asks: [{ p: '101', s: '2' }]
        }
      },
      {
        channel: 'futures.obu',
        event: 'update',
        result: {
          t: timestamp + 1,
          s: 'ob.BTC_USDT.400',
          full: true,
          u: 100,
          b: [['100', '3']],
          a: [['101', '4']]
        }
      },
      { channel: 'futures.order_book', event: 'update', result: [{ t: timestamp + 2, c: 'BTC_USDT', p: '100', s: '5' }] },
      {
        channel: 'futures.obu',
        event: 'update',
        result: {
          t: timestamp + 3,
          s: 'ob.BTC_USDT.400',
          U: 101,
          u: 101,
          b: [['100', '6']]
        }
      },
      // Legacy continues sending snapshots after the OBU book has initialized.
      {
        channel: 'futures.order_book',
        event: 'all',
        result: {
          t: timestamp + 4,
          contract: 'BTC_USDT',
          bids: [{ p: '100', s: '7' }],
          asks: [{ p: '101', s: '8' }]
        }
      },
      {
        channel: 'futures.obu',
        event: 'update',
        result: {
          t: timestamp + 5,
          s: 'ob.BTC_USDT.400',
          U: 102,
          u: 102,
          b: [['100', '0']]
        }
      }
    ]

    for (const [at, expected] of [
      [
        '2026-10-20T23:59:59.999Z',
        [
          [true, 1, 0],
          [false, 5, 2],
          [true, 7, 4]
        ]
      ],
      [
        '2026-10-21T00:00:00.000Z',
        [
          [true, 3, 1],
          [false, 6, 3],
          [false, 0, 5]
        ]
      ],
      [
        '2026-10-21T00:00:00.000Z',
        [
          [true, 3, 1],
          [false, 6, 3],
          [false, 0, 5]
        ]
      ]
    ] as const) {
      const localTimestamp = new Date(at)
      const mapper = normalizeBookChanges('gate-io-futures', localTimestamp)
      const output = messages.flatMap((message) => (mapper.canHandle(message) ? [...mapper.map(message, localTimestamp)!] : []))
      assert.deepStrictEqual(
        output.map((change) => [change.isSnapshot, change.bids[0].amount, change.timestamp.valueOf() - timestamp]),
        expected
      )
      assert.ok(output.every((change) => change.symbol === 'BTC_USDT' && change.localTimestamp === localTimestamp))
    }
  })

  test('map Gate futures OBU snapshots, one-sided deltas, and delivery snapshots', () => {
    const mapper = normalizeBookChanges('gate-io-futures', new Date('2026-10-21T00:00:00Z'))
    const localTimestamp = new Date('2026-10-21T00:00:01Z')
    // Gate OBU docs: native full snapshot, followed by an incremental deletion.
    const full = {
      channel: 'futures.obu',
      event: 'update',
      result: { t: 1743673026995, full: true, s: 'ob.BTC_USDT.400', u: 79072179673, b: [['83705.9', '30166']], a: [['83706', '4208']] }
    }
    assert.strictEqual(mapper.canHandle(full), true)
    assert.deepStrictEqual(
      [...mapper.map(full, localTimestamp)!],
      [
        {
          type: 'book_change',
          symbol: 'BTC_USDT',
          exchange: 'gate-io-futures',
          isSnapshot: true,
          bids: [{ price: 83705.9, amount: 30166 }],
          asks: [{ price: 83706, amount: 4208 }],
          timestamp: new Date(1743673026995),
          localTimestamp
        }
      ]
    )
    const delta = {
      channel: 'futures.obu',
      event: 'update',
      result: {
        t: 1743673027017,
        s: 'ob.BTC_USDT.400',
        U: 79072179674,
        u: 79072179694,
        b: [
          ['83705.9', '0'],
          ['83702.2', '0.25']
        ]
      }
    }
    const [change] = [...mapper.map(delta, localTimestamp)!]
    assert.strictEqual(change.isSnapshot, false)
    assert.deepStrictEqual(change.bids, [
      { price: 83705.9, amount: 0 },
      { price: 83702.2, amount: 0.25 }
    ])
    assert.deepStrictEqual(change.asks, [])
    assert.strictEqual(change.localTimestamp, localTimestamp)
    // Live delivery capture, 2026-10-12: full snapshots use event=all.
    const delivery = {
      channel: 'futures.obu',
      event: 'all',
      result: {
        t: 1791797252022,
        full: true,
        s: 'ob.ETH_USDT_20261023.100',
        u: 520794,
        b: [['2552.68', '2']],
        a: [['2554.36', '163']]
      }
    }
    assert.strictEqual(mapper.canHandle(delivery), true)
    const [snapshot] = [...mapper.map(delivery, localTimestamp)!]
    assert.strictEqual(snapshot.symbol, 'ETH_USDT_20261023')
    assert.strictEqual(snapshot.isSnapshot, true)
    assert.deepStrictEqual(snapshot.bids, [{ price: 2552.68, amount: 2 }])
    assert.strictEqual(mapper.canHandle({ channel: 'futures.obu', event: 'subscribe', result: { status: 'success' } }), false)
    assert.strictEqual(mapper.canHandle({ channel: 'futures.order_book', event: 'all', result: {} }), false)
    assert.strictEqual([...mapper.map(full, localTimestamp)!][0].isSnapshot, true)
  })

  test('map every Gate liquidation in a batch using its own time and signed order size', () => {
    const mapper = normalizeLiquidations('gate-io-futures', new Date('2026-10-21T00:00:00Z'))
    const localTimestamp = new Date('2026-10-21T00:00:01Z')
    const message = {
      channel: 'futures.public_liquidates',
      event: 'update',
      time_ms: 1541505434123,
      result: [
        { price: '215.1', size: '-124.5', time: 1541486601123, contract: 'BTC_USDT' },
        { price: '215.2', size: '10.5', time: 1541486601456, contract: 'BTC_USDT' }
      ]
    }
    assert.strictEqual(mapper.canHandle(message), true)
    assert.deepStrictEqual(
      [...mapper.map(message, localTimestamp)!],
      [
        {
          type: 'liquidation',
          exchange: 'gate-io-futures',
          symbol: 'BTC_USDT',
          id: undefined,
          price: 215.1,
          amount: 124.5,
          side: 'sell',
          timestamp: new Date(1541486601123),
          localTimestamp
        },
        {
          type: 'liquidation',
          exchange: 'gate-io-futures',
          symbol: 'BTC_USDT',
          id: undefined,
          price: 215.2,
          amount: 10.5,
          side: 'buy',
          timestamp: new Date(1541486601456),
          localTimestamp
        }
      ]
    )
    assert.strictEqual(mapper.canHandle({ channel: 'futures.public_liquidates', event: 'subscribe' }), false)
    assert.deepStrictEqual([...mapper.map({ ...message, result: [] }, localTimestamp)!], [])
  })

  test('Gate tickers map next funding seconds and emit funding-time-only changes', () => {
    const localTimestamp = new Date('2026-10-12T11:15:22.608Z')
    for (const [contract, interval] of [
      ['BTC_USD', 28800],
      ['BTC_USDT', 14400],
      ['BTC_USD1', 3600]
    ] as const) {
      const mapper = normalizeDerivativeTickers('gate-io-futures', localTimestamp)
      // Perpetual ticker fields captured from Gate on 2026-10-12.
      const ticker = {
        contract,
        last: '83389.7',
        funding_rate: '0.000061',
        funding_rate_indicative: '0.000061',
        mark_price: '83389.6',
        index_price: '83415.9',
        total_size: '528972382'
      }
      const message = { channel: 'futures.tickers', event: 'update', time: 1791803722, time_ms: 1791803722334 }
      const [historical] = [...mapper.map({ ...message, result: ticker }, localTimestamp)!]
      assert.strictEqual(historical.fundingTimestamp, undefined)

      const result = { ...ticker, funding_next_apply: 1791820800 }
      const [initial] = [...mapper.map({ ...message, result: [result] }, localTimestamp)!]
      assert.deepStrictEqual(initial.fundingTimestamp, new Date('2026-10-12T16:00:00Z'))
      assert.strictEqual(initial.localTimestamp, localTimestamp)
      assert.strictEqual(initial.timestamp.valueOf(), message.time_ms)
      assert.deepStrictEqual([...mapper.map({ ...message, result: [result] }, localTimestamp)!], [])

      const [next] = [...mapper.map({ ...message, result: { ...result, funding_next_apply: 1791820800 + interval } }, localTimestamp)!]
      assert.strictEqual(next.fundingTimestamp?.valueOf(), Date.parse('2026-10-12T16:00:00Z') + interval * 1000)
      assert.strictEqual(next.fundingRate, initial.fundingRate)
    }
  })

  test('Gate delivery tickers leave empty funding fields undefined', () => {
    const mapper = normalizeDerivativeTickers('gate-io-futures', new Date('2026-10-21T00:00:00Z'))
    const localTimestamp = new Date('2026-10-21T00:00:01Z')
    const message = {
      time: 1791797256,
      time_ms: 1791797256796,
      channel: 'futures.tickers',
      event: 'update',
      result: [
        {
          contract: 'DOGE_USDT_20261023',
          last: '0.08726',
          funding_rate: '',
          funding_rate_indicative: '',
          mark_price: '0.08733',
          index_price: '0.08723',
          total_size: '235'
        }
      ]
    }
    const [ticker] = [...mapper.map(message, localTimestamp)!]
    assert.strictEqual(ticker.fundingRate, undefined)
    assert.strictEqual(ticker.predictedFundingRate, undefined)
    assert.strictEqual(ticker.fundingTimestamp, undefined)
    assert.strictEqual(ticker.openInterest, 235)
    assert.strictEqual(ticker.timestamp.valueOf(), 1791797256796)
  })

  test('map poloniex messages', () => {
    const messages = [
      [
        14,
        98112891,
        [
          [
            'i',
            {
              currencyPair: 'BTC_BTS',
              orderBook: [
                {
                  '0.00000253': '11210.09190734',
                  '0.00000254': '264.83225116'
                },
                {
                  '0.00000252': '184.56548785'
                }
              ]
            }
          ]
        ],
        'BTC_BTS'
      ],
      [14, 98112892, [['o', 1, '0.00000249', '84147.13099837']], 'BTC_BTS'],
      [
        239,
        158180518,
        [
          ['o', 0, '158.19075628', '3.74516873'],
          ['t', '572068', 1, '158.19075628', '0.16519127', 1593561602]
        ],
        'USDC_BCHSV'
      ],
      [
        231,
        80867762,
        [
          ['o', 1, '0.03647020', '2075.23326384'],
          ['o', 1, '0.03647022', '2174.03060057']
        ],
        'USDT_MANA'
      ],
      [
        14,
        98112906,
        [
          ['o', 0, '0.00000253', '8597.42720734'],
          ['o', 0, '0.00000254', '2877.49695116']
        ]
      ],
      [
        212,
        117638587,
        [
          ['o', 0, '0.25355332', '0.00000000'],
          ['o', 0, '0.25245395', '4565.00000000']
        ]
      ],
      [
        114,
        574692726,
        [
          ['o', 1, '0.00695218', '0.00000000'],
          ['o', 1, '0.00695217', '0.00000000'],
          ['t', '20441515', 0, '0.00695218', '98.55153490', 1593561636],
          ['t', '20441516', 0, '0.00695217', '1.72607982', 1593561636]
        ],
        'BTC_XMR'
      ],
      [14, 98527492, [['t', 10384654, 1, '0.00000226', '299.99145733', 1597167360]], 'BTC_BTS']
    ]

    let poloniexMapper = createMapper('poloniex', new Date('2022-08-01T00:00:01.2750543Z'))

    for (const message of messages) {
      const mappedMessages = poloniexMapper.map(message, new Date('2020-07-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }

    const v2Messages = [
      {
        event: 'subscribe',
        channel: 'trades',
        symbols: ['DASH_BTC', 'XEM_BTC']
      },
      {
        channel: 'trades',
        data: [
          {
            symbol: 'USDD_USDT',
            amount: '53.17153856',
            quantity: '53.0866',
            takerSide: 'sell',
            createTime: 1659916859838,
            price: '1.0016',
            id: '60100203',
            ts: 1659916859843
          }
        ]
      },
      {
        channel: 'book_lv2',
        data: [
          {
            symbol: 'VSP_TRX',
            createTime: 1659900600092,
            asks: [['245.688', '145.01703']],
            bids: [['0.062', '510.51612']],
            lastId: 85,
            id: 86,
            ts: 1659916800614
          }
        ],
        action: 'snapshot'
      },
      {
        channel: 'book_lv2',
        data: [
          {
            symbol: 'AAVE_BTC',
            createTime: 1659916859818,
            asks: [['0.004387', '1.18']],
            bids: [],
            lastId: 20251,
            id: 20252,
            ts: 1659916859824
          }
        ],
        action: 'update'
      }
    ]

    poloniexMapper = createMapper('poloniex', new Date('2022-08-02T00:00:01.2750543Z'))

    for (const message of v2Messages) {
      const mappedMessages = poloniexMapper.map(message, new Date('2022-08-02T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map coinflex messages', () => {
    const messages = [
      { channel: 'futures/depth:BTC-USD-SWAP-LIN', event: 'subscribe', success: true, timestamp: 1594684800279 },
      { channel: 'trade:BTC-USD-SWAP-LIN', event: 'subscribe', success: true, timestamp: 1594684800280 },
      { channel: 'ticker:BTC-USD-SWAP-LIN', event: 'subscribe', success: true, timestamp: 1594684800280 },
      {
        data: [
          {
            instrumentId: 'BTC-USD',
            seqNum: 1594613594001171264,
            asks: [
              [9241, 1, 0, 0],
              [9243.5, 0.967, 0, 0]
            ],
            checksum: 0,
            bids: [
              [9239.9, 0.46, 0, 0],
              [9238.1, 0.5, 0, 0]
            ],
            timestamp: '1594684800290'
          }
        ],
        action: 'partial',
        table: 'futures/depth'
      },
      {
        data: [
          {
            side: 'SELL',
            quantity: '0.499900000',
            price: '9237.500000000',
            marketCode: 'BTC-USD-SWAP-LIN',
            tradeId: '160061323905884640',
            timestamp: '1594684856487'
          }
        ],
        table: 'trade'
      },
      {
        data: [
          {
            currencyVolume24h: '0.999800000',
            high24h: '9237.500000000',
            last: '9237.500000000',
            lastQty: '0.499900000',
            low24h: '9237.500000000',
            markPrice: '9225.5',
            marketCode: 'BTC-USD-SWAP-LIN',
            open24h: '9237.500000000',
            openInterest: '95.868400010',
            timestamp: '1594684800000',
            volume24h: '9235.652500000000000000'
          }
        ],
        table: 'ticker'
      },
      {
        data: [
          {
            side: 'BUY',
            quantity: '0.258000000',
            price: '9215.000000000',
            marketCode: 'BTC-USD-SWAP-LIN',
            tradeId: '160061323905902676',
            timestamp: '1594738801694'
          }
        ],
        table: 'trade'
      },
      {
        data: [
          {
            side: 'SELL',
            quantity: '0.817000000',
            price: '9218.000000000',
            marketCode: 'BTC-USD-SWAP-LIN',
            tradeId: '160061323905902717',
            timestamp: '1594738849445'
          }
        ],
        table: 'trade'
      },
      {
        data: [
          {
            currencyVolume24h: '21206.000000000',
            high24h: '0.304000000',
            last: '0.284000000',
            lastQty: '100.000000000',
            low24h: '0.284000000',
            markPrice: '0.28725862068965517241',
            marketCode: 'FLEX-USD',
            open24h: '0.304000000',
            openInterest: '0',
            timestamp: '1594737689712',
            volume24h: '6262.576000000000000000'
          }
        ],
        table: 'ticker'
      },
      {
        data: [
          {
            currencyVolume24h: '4234.002000000',
            high24h: '86.000000000',
            last: '83.000000000',
            lastQty: '17.979000000',
            low24h: '81.000000000',
            marketCode: 'BTC-USD-SPR-QP-LIN',
            open24h: '82.000000000',
            openInterest: '0',
            timestamp: '1594733816647',
            volume24h: '39119727.0229900000000000000'
          }
        ],
        table: 'ticker'
      }
    ]

    const coinflexMapper = createMapper('coinflex')

    for (const message of messages) {
      const mappedMessages = coinflexMapper.map(message, new Date('2020-07-01T00:00:01.2750543Z'))
      snapshot(mappedMessages)
    }
  })

  test('map upbit messages', () => {
    const messages = [
      {
        type: 'orderbook',
        code: 'KRW-DOT',
        timestamp: 1614729599677,
        total_ask_size: 1415.12521016,
        total_bid_size: 8058.44442437,
        orderbook_units: [
          { ask_price: 41840.0, bid_price: 41730.0, ask_size: 103.6, bid_size: 47.62562404 },
          { ask_price: 0, bid_price: 41720.0, ask_size: 102.9, bid_size: 250.0 }
        ],
        stream_type: 'REALTIME'
      },
      {
        type: 'trade',
        code: 'KRW-DOGE',
        timestamp: 1614729599905,
        trade_date: '2021-03-02',
        trade_time: '23:59:59',
        trade_timestamp: 1614729599000,
        trade_price: 58.4,
        trade_volume: 836.12040133,
        ask_bid: 'ASK',
        prev_closing_price: 57.5,
        change: 'RISE',
        change_price: 0.9,
        sequential_id: 1614729599000000,
        stream_type: 'REALTIME'
      },
      {
        type: 'orderbook',
        code: 'USDT-ETC',
        timestamp: 1691530805062000,
        total_ask_size: 426.46961964,
        total_bid_size: 923.86058218,
        orderbook_units: [
          { ask_price: 18.14783928, bid_price: 17.56010719, ask_size: 8.3912024, bid_size: 10.76125737 },
          { ask_price: 19.06366929, bid_price: 17.56008962, ask_size: 114.26866982, bid_size: 0.60098647 },
          { ask_price: 19.06385993, bid_price: 17.46376733, ask_size: 68.19185642, bid_size: 40.08298935 },
          { ask_price: 19.12, bid_price: 17.46376727, ask_size: 0.72930705, bid_size: 85.89212039 },
          { ask_price: 19.21804586, bid_price: 17.46351855, ask_size: 2.43102349, bid_size: 10.37437886 },
          { ask_price: 19.38409889, bid_price: 17.46323533, ask_size: 3.99384271, bid_size: 458.10526221 },
          { ask_price: 19.47096205, bid_price: 17.46323528, ask_size: 7.56318421, bid_size: 258.85092546 },
          { ask_price: 19.5, bid_price: 17.4250661, ask_size: 10.0, bid_size: 0.22290428 },
          { ask_price: 20.0, bid_price: 17.4018, ask_size: 10.0, bid_size: 43.70611632 },
          { ask_price: 20.3795999, bid_price: 17.07913668, ask_size: 24.02061287, bid_size: 10.35403701 },
          { ask_price: 20.5, bid_price: 15.835, ask_size: 11.0, bid_size: 1.19942792 },
          { ask_price: 20.86938843, bid_price: 15.33571539, ask_size: 16.54438329, bid_size: 0.52467383 },
          { ask_price: 20.945925, bid_price: 15.045, ask_size: 0.7249055, bid_size: 1.25611255 },
          { ask_price: 21.77325748, bid_price: 15.0, ask_size: 104.42260532, bid_size: 1.44779497 },
          { ask_price: 22.0, bid_price: 14.994004, ask_size: 44.18802656, bid_size: 0.48159519 }
        ],
        stream_type: 'REALTIME'
      }
    ]

    const upbit = createMapper('upbit')

    for (const message of messages) {
      const mappedMessages = upbit.map(message, new Date('2021-03-02T23:59:59.000Z'))
      snapshot(mappedMessages)
    }
  })

  test('map bithumb messages', () => {
    const messages = [
      {
        type: 'trade',
        code: 'KRW-BTC',
        trade_price: 116280000,
        trade_volume: 0.0008,
        ask_bid: 'BID',
        prev_closing_price: 115801000,
        change: 'RISE',
        change_price: 479000,
        trade_date: '2026-09-22',
        trade_time: '18:59:10',
        trade_timestamp: 1790071150078,
        sequential_id: '1077860633149466017',
        timestamp: 1790071150369,
        stream_type: 'SNAPSHOT'
      },
      {
        type: 'trade',
        code: 'KRW-BTC',
        trade_price: 116281000,
        trade_volume: 0.0012,
        ask_bid: 'ASK',
        prev_closing_price: 115801000,
        change: 'RISE',
        change_price: 480000,
        trade_date: '2026-09-22',
        trade_time: '18:59:11',
        trade_timestamp: 1790071151078,
        sequential_id: '1077860633149466018',
        timestamp: 1790071151369,
        stream_type: 'REALTIME'
      },
      {
        type: 'orderbook',
        code: 'KRW-BTC',
        total_ask_size: 0.0193,
        total_bid_size: 0.0694,
        orderbook_units: [
          { ask_price: 116280000, bid_price: 116263000, ask_size: 0.0168, bid_size: 0.0521 },
          { ask_price: 116282000, bid_price: 116261000, ask_size: 0, bid_size: 0.0026 }
        ],
        level: 1,
        timestamp: 1790071156406290,
        stream_type: 'SNAPSHOT'
      }
    ]

    const bithumb = createMapper('bithumb')

    assert.deepEqual(normalizeTrades('bithumb', new Date()).getFilters(['krw-btc']), [{ channel: 'trade', symbols: ['KRW-BTC'] }])
    assert.deepEqual(normalizeBookChanges('bithumb', new Date()).getFilters(['krw-btc']), [{ channel: 'orderbook', symbols: ['KRW-BTC'] }])

    for (const message of messages) {
      snapshot(bithumb.map(message, new Date('2026-09-22T19:00:00.000Z')))
    }
  })

  test('map ascendex messages', () => {
    const messages = [
      { m: 'trades', symbol: 'BNB/USDT', data: [{ p: '233.9451', q: '0.30', ts: 1616716800368, bm: true, seqnum: 36028837135976585 }] },
      {
        m: 'trades',
        symbol: 'BTC/USDT',
        data: [
          { p: '51297.85', q: '0.03393', ts: 1616716801842, bm: false, seqnum: 72057619793078351 },
          { p: '51299.54', q: '0.00457', ts: 1616716801928, bm: false, seqnum: 72057619793078385 }
        ]
      },
      { m: 'depth-realtime', symbol: 'XRP/USDT', data: { ts: 1621814400204, seqnum: 39862426, asks: [], bids: [['0.7892', '0']] } },
      {
        m: 'depth-snapshot-realtime',
        symbol: 'XRP/USDT',
        data: {
          ts: 0,
          seqnum: 39862426,
          asks: [['0.7898', '1899']],
          bids: [
            ['0.78958', '498'],
            ['0.78952', '499']
          ]
        }
      },
      { m: 'depth-realtime', symbol: 'XRP/USDT', data: { ts: 1621814400266, seqnum: 39862427, asks: [], bids: [['0.78721', '0']] } },
      { m: 'trades', symbol: 'BTC-PERP', data: [{ p: '34816', q: '0.0500', ts: 1621814424397, bm: true, seqnum: 180143987382487678 }] },
      {
        m: 'futures-pricing-data',
        con: [
          {
            t: 1621814344113,
            s: 'BTC-PERP',
            mp: '34638.370817096',
            ip: '34670.285',
            oi: '80.2099',
            r: '0.000093927',
            f: 1621814400000,
            fi: 28800000
          }
        ],
        col: [{ a: 'BCH', p: '552.29' }]
      },

      { m: 'bbo', symbol: 'PROM/USDT', data: { ts: 1633910400019, bid: ['17.39749', '2'], ask: ['17.67664', '21'] } }
    ]

    const ascendexMapper = createMapper('ascendex')

    for (const message of messages) {
      const mappedMessages = ascendexMapper.map(message, new Date('2021-05-24T00:59:59.000Z'))
      snapshot(mappedMessages)
    }
  })

  test('map dydx messages', () => {
    const messages = [
      {
        type: 'subscribed',
        connection_id: '22be6448-1464-45ff-ae7d-1204eac64d0f',
        message_id: 2,
        channel: 'v3_trades',
        id: '1INCH-USD',
        contents: {
          trades: [{ side: 'BUY', size: '63', price: '5.632', createdAt: '2021-04-30T23:08:12.481Z' }]
        }
      },
      {
        type: 'channel_data',
        connection_id: 'e368fe1e-a007-44bd-9532-8eacc81a8bbc',
        message_id: 229,
        id: 'BTC-USD',
        channel: 'v3_trades',
        contents: {
          trades: [
            { size: '0.075', side: 'SELL', price: '57696', createdAt: '2021-05-01T00:00:34.046Z' },
            { size: '0.425', side: 'SELL', price: '57673', createdAt: '2021-05-01T00:00:34.046Z' }
          ]
        }
      },
      {
        type: 'subscribed',
        connection_id: '22be6448-1464-45ff-ae7d-1204eac64d0f',
        message_id: 1,
        channel: 'v3_orderbook',
        id: '1INCH-USD',
        contents: {
          bids: [{ price: '5', offset: '118546101', size: '50' }],
          asks: [{ price: '7', offset: '120842096', size: '20' }]
        }
      },
      {
        type: 'channel_data',
        connection_id: '22be6448-1464-45ff-ae7d-1204eac64d0f',
        message_id: 161,
        id: '1INCH-USD',
        channel: 'v3_orderbook',
        contents: {
          offset: '125090042',
          bids: [],
          asks: [
            ['5.664', '3000'],
            ['5.666', '0']
          ]
        }
      },
      {
        type: 'channel_data',
        connection_id: '22be6448-1464-45ff-ae7d-1204eac64d0f',
        message_id: 161,
        id: '1INCH-USD',
        channel: 'v3_orderbook',
        contents: {
          offset: '125090041',
          bids: [],
          asks: [
            ['5.664', '4000'],
            ['5.666', '5']
          ]
        }
      },
      {
        type: 'subscribed',
        connection_id: '8c11ee31-dbca-49fa-9df0-fc973948b7b5',
        message_id: 3,
        channel: 'v3_markets',
        contents: {
          markets: {
            'BTC-USD': {
              market: 'BTC-USD',
              status: 'ONLINE',
              baseAsset: 'BTC',
              quoteAsset: 'USD',
              stepSize: '0.0001',
              tickSize: '1',
              indexPrice: '57794.7000',
              oraclePrice: '57880.5200',
              priceChange24H: '4257.9',
              nextFundingRate: '0.0000587260',
              nextFundingAt: '2021-05-01T00:00:00.000Z',
              minOrderSize: '0.001',
              type: 'PERPETUAL',
              initialMarginFraction: '0.04',
              maintenanceMarginFraction: '0.03',
              volume24H: '4710467.697100',
              trades24H: '663',
              openInterest: '101.2026',
              incrementalInitialMarginFraction: '0.01',
              incrementalPositionSize: '0.5',
              maxPositionSize: '30',
              baselinePositionSize: '1.0',
              allTimeLiquidationQuoteVolume: '3001153.615633',
              dailyLiquidationQuoteVolume: '6047.074828'
            }
          }
        }
      },
      {
        type: 'channel_data',
        connection_id: '8c11ee31-dbca-49fa-9df0-fc973948b7b5',
        message_id: 221,
        channel: 'v3_markets',
        contents: { 'BTC-USD': { volume24H: '4739305.922100', trades24H: '665', openInterest: '101.2776' } }
      },
      {
        type: 'subscribed',
        connection_id: '989837bd-ea9b-4812-9744-c482199867fa',
        message_id: 1,
        channel: 'v3_orderbook',
        id: 'ETH-USD',
        contents: {
          bids: [],
          asks: [{ price: '2531.2', offset: '378828475', size: '0' }]
        }
      },
      {
        type: 'channel_data',
        connection_id: '989837bd-ea9b-4812-9744-c482199867fa',
        message_id: 12211,
        id: 'ETH-USD',
        channel: 'v3_orderbook',
        contents: { offset: '378910896', bids: [], asks: [['2531.2', '2.5']] }
      },

      {
        type: 'channel_data',
        connection_id: '989837bd-ea9b-4812-9744-c482199867fa',
        message_id: 12259,
        id: 'ETH-USD',
        channel: 'v3_orderbook',
        contents: { offset: '378911283', bids: [['2531.2', '9.35']], asks: [['2531.2', '0']] }
      },

      {
        type: 'channel_data',
        connection_id: '989837bd-ea9b-4812-9744-c482199867fa',
        message_id: 12260,
        id: 'ETH-USD',
        channel: 'v3_trades',
        contents: { trades: [{ size: '2.5', side: 'BUY', price: '2531.2', createdAt: '2021-06-16T04:32:06.470Z' }] }
      }
    ]

    const dydxMapper = createMapper('dydx')

    for (const message of messages) {
      const mappedMessages = dydxMapper.map(message, new Date('2021-05-01T00:00:37.000Z'))
      snapshot(mappedMessages)
    }
  })

  test('map serum messages', () => {
    const messages = [
      {
        type: 'l2snapshot',
        market: 'RAY/USDT',
        timestamp: '2021-05-21T23:58:56.899Z',
        slot: 79469186,
        version: 3,
        asks: [
          ['5.235', '2571.1'],
          ['5.240', '992.7']
        ],
        bids: [['5.202', '2405.1']]
      },
      {
        type: 'l2update',
        market: 'BTC/USDT',
        timestamp: '2021-05-22T00:00:00.101Z',
        slot: 79469279,
        version: 3,
        asks: [['37905.7', '0.0000']],
        bids: [['36304.8', '0.0000']]
      },
      {
        type: 'trade',
        market: 'RAY/USDT',
        timestamp: '2021-05-22T00:00:59.448Z',
        slot: 79469377,
        version: 3,
        id: '96845406386975144808722|185.8|1621641659448',
        side: 'buy',
        price: '5.235',
        size: '185.8'
      },
      {
        type: 'quote',
        market: 'OXY/USDT',
        timestamp: '2021-09-30T23:55:43.411Z',
        slot: 99161001,
        version: 3,
        bestAsk: ['2.2417', '995'],
        bestBid: ['2.2173', '3051']
      }
    ]

    const serumMapper = createMapper('serum')

    for (const message of messages) {
      const mappedMessages = serumMapper.map(message, new Date('2021-05-22T00:00:59.4642130Z'))
      snapshot(mappedMessages)
    }
  })
})

test('map bybit spot messages', () => {
  const messages = [
    { topic: 'depth', event: 'cancel', params: { symbol: 'DFIUSDT', binary: 'false', symbolName: 'DFIUSDT' }, code: '0', msg: 'Success' },
    {
      topic: 'depth',
      event: 'sub',
      params: { symbol: 'SAND2SUSDT', binary: 'false', symbolName: 'SAND2SUSDT' },
      code: '0',
      msg: 'Success'
    },
    {
      topic: 'depth',
      params: { symbol: 'BITBTC', binary: 'false', symbolName: 'BITBTC' },
      data: {
        s: 'BITBTC',
        t: 1659311999986,
        v: '132777961_22362914_8',
        b: [['0.00002949', '25862.5']],
        a: [['0.00002951', '555.8']]
      }
    },

    {
      topic: 'trade',
      params: { symbol: 'ETHUSDT', binary: 'false', symbolName: 'ETHUSDT' },
      data: { v: '2280000000007453966', t: 1659312000103, p: '1678.54', q: '1.4', m: true }
    },

    {
      topic: 'bookTicker',
      params: { symbol: 'BTCUSDT', binary: 'false', symbolName: 'BTCUSDT' },
      data: { symbol: 'BTCUSDT', bidPrice: '23293.19', bidQty: '0.052479', askPrice: '23293.37', askQty: '0.001651', time: 1659312000113 }
    }
  ]

  let bybitSpotMapper = createMapper('bybit-spot', new Date('2021-05-22T00:00:59.4642130Z'))

  for (const message of messages) {
    const mappedMessages = bybitSpotMapper.map(message, new Date('2021-05-22T00:00:59.4642130Z'))
    snapshot(mappedMessages)
  }

  const messagesV5 = [
    {
      topic: 'publicTrade.BTCUSDT',
      ts: 1680652847526,
      type: 'snapshot',
      data: [
        { i: '2290000000050703789', T: 1680652847524, p: '28165.38', v: '0.041732', S: 'Sell', s: 'BTCUSDT', BT: false },
        { i: '2290000000050703790', T: 1680652847524, p: '28165.38', v: '0.008513', S: 'Sell', s: 'BTCUSDT', BT: false },
        { i: '2290000000050703791', T: 1680652847524, p: '28165.38', v: '0.042384', S: 'Sell', s: 'BTCUSDT', BT: false },
        { i: '2290000000050703792', T: 1680652847524, p: '28165.38', v: '0.055371', S: 'Sell', s: 'BTCUSDT', BT: false }
      ]
    },
    {
      topic: 'publicTrade.BTCUSDC',
      ts: 1680688980000,
      type: 'snapshot',
      data: [{ i: '2240000000041223438', T: 1680688979998, p: '28528.98', v: '0.00433', S: 'Buy', s: 'BTCUSDC', BT: false }]
    },
    {
      topic: 'orderbook.1.BTCUSDT',
      ts: 1680652806504,
      type: 'snapshot',
      data: { s: 'BTCUSDT', b: [['28165.07', '0.175231']], a: [['28165.08', '0.996816']], u: 20404754, seq: 4281281856 }
    },
    {
      topic: 'orderbook.1.BTCUSDT',
      ts: 1680652806615,
      type: 'delta',
      data: { s: 'BTCUSDT', b: [['28165.07', '0.166754']], a: [], u: 20404755, seq: 4281281875 }
    },
    {
      topic: 'orderbook.50.BTCUSDT',
      ts: 1680652808065,
      type: 'snapshot',
      data: {
        s: 'BTCUSDT',
        b: [['28162.57', '0.07562']],
        a: [['28162.58', '0.506829']],
        u: 59438060,
        seq: 4281282229
      }
    },
    {
      topic: 'orderbook.50.BTCUSDT',
      ts: 1680652808085,
      type: 'delta',
      data: {
        s: 'BTCUSDT',
        b: [
          ['28161.04', '0.177474'],
          ['28145.71', '0']
        ],
        a: [['28184.33', '0']],
        u: 59438061,
        seq: 4281282232
      }
    }
  ]
  bybitSpotMapper = createMapper('bybit-spot', new Date('2023-04-05T00:00:59.4642130Z'))

  for (const message of messagesV5) {
    const mappedMessages = bybitSpotMapper.map(message, new Date('2023-04-05T00:00:59.4642130Z'))
    snapshot(mappedMessages)
  }
})

test('map crypto-com messages', () => {
  const messages = [
    { id: 1, code: 0, method: 'subscribe' },
    {
      code: 0,
      method: 'subscribe',
      result: {
        instrument_name: 'RSR_USDT',
        subscription: 'trade.RSR_USDT',
        channel: 'trade',
        data: [
          { dataTime: 1653917168407, d: 2552833547970376845, s: 'BUY', p: 0.00737, q: 6.9, t: 1653917168398, i: 'RSR_USDT' },
          { dataTime: 1653917167913, d: 2552833531650627373, s: 'BUY', p: 0.00737, q: 0.1, t: 1653917167912, i: 'RSR_USDT' }
        ]
      }
    },
    {
      code: 0,
      method: 'subscribe',
      result: {
        instrument_name: 'GODS_USDT',
        subscription: 'trade.GODS_USDT',
        channel: 'trade',
        data: [{ dataTime: 1659311999946, d: 2733854056108316782, s: 'SELL', p: 0.4272, q: 0.04, t: 1659311999941, i: 'GODS_USDT' }]
      }
    },
    {
      code: 0,
      method: 'subscribe',
      result: {
        instrument_name: 'YFI_USDT',
        subscription: 'ticker.YFI_USDT',
        channel: 'ticker',
        data: [{ i: 'YFI_USDT', b: 7892.58, k: 7905.8, a: 7905.8, t: 1653917205936, v: 16.9967, h: 8287.99, l: 7379.2, c: 324.02 }]
      }
    },
    {
      code: 0,
      method: 'subscribe',
      result: {
        instrument_name: 'AAVE_USDT',
        subscription: 'book.AAVE_USDT.150',
        channel: 'book',
        depth: 150,
        data: [
          {
            bids: [[97.44, 7.5202, 1]],
            asks: [
              [97.685, 9.8577, 1],

              [302.01, 0.005, 1]
            ],
            t: 1659311999918,
            s: 702658069
          }
        ]
      }
    },
    {
      code: 0,
      method: 'subscribe',
      result: {
        instrument_name: 'DOT_USDT',
        subscription: 'book.DOT_USDT.150',
        channel: 'book.update',
        depth: 150,
        data: [
          {
            update: {
              bids: [
                [8.6143, 4.694, 1],
                [8.6135, 0, 0]
              ],
              asks: [[8.6427, 696.434, 2]]
            },
            t: 1659312000046,
            s: 763793123
          }
        ]
      }
    },
    {
      code: 0,
      method: 'subscribe',
      result: {
        instrument_name: 'BTC_USDT',
        subscription: 'trade.BTC_USDT',
        channel: 'trade',
        data: [
          { dataTime: 1659312000505, d: 2733854074994198560, s: 'SELL', p: 23297.35, q: 0.04, t: 1659312000503, i: 'BTC_USDT' },
          { dataTime: 1659312000480, d: 2733854074175694048, s: 'SELL', p: 23297.35, q: 0.04, t: 1659312000479, i: 'BTC_USDT' },
          { dataTime: 1659312000450, d: 2733854073183727584, s: 'SELL', p: 23297.35, q: 0.04, t: 1659312000449, i: 'BTC_USDT' }
        ]
      }
    },
    {
      id: -1,
      code: 0,
      method: 'subscribe',
      result: {
        channel: 'ticker',
        instrument_name: 'APEUSD-PERP',
        subscription: 'ticker.APEUSD-PERP',
        id: -1,
        data: [
          {
            h: '4.7743',
            l: '4.6082',
            a: '4.6121',
            c: '-0.0144',
            b: '4.6121',
            bs: '25',
            k: '4.6148',
            ks: '131',
            i: 'APEUSD-PERP',
            v: '123899',
            vv: '580747.59',
            oi: '55851',
            t: 1667320303754
          }
        ]
      }
    },
    {
      id: -1,
      code: 0,
      method: 'subscribe',
      result: {
        channel: 'book.update',
        subscription: 'book.DOGE_USDT.50',
        instrument_name: 'DOGE_USDT',
        depth: 50,
        data: [
          {
            update: {
              asks: [['0.136338', '1312', '1']],
              bids: [['0.116116', '0', '0']]
            },
            t: 1667320303772,
            tt: 1667320303761,
            u: 41261686400,
            pu: 41261671840,
            cs: -807443798
          }
        ]
      }
    },
    {
      id: -1,
      code: 0,
      method: 'subscribe',
      result: {
        channel: 'trade',
        subscription: 'trade.BTC_USDT',
        instrument_name: 'BTC_USDT',
        data: [{ d: '4611686018428108636', t: 1667320314770, p: '20432.51', q: '0.01163', s: 'SELL', i: 'BTC_USDT' }]
      }
    },
    {
      id: -1,
      code: 0,
      method: 'subscribe',
      result: {
        channel: 'trade',
        subscription: 'trade.BTCUSD-PERP',
        instrument_name: 'BTCUSD-PERP',
        data: [
          { d: '4611686018471467093', t: 1667320276193, p: '20439.5', q: '0.0050', s: 'SELL', i: 'BTCUSD-PERP' },
          { d: '4611686018471467093', t: 1667320276193, p: '20439.5', q: '0.1000', s: 'SELL', i: 'BTCUSD-PERP' },
          { d: '4611686018471467093', t: 1667320276193, p: '20439.5', q: '0.0050', s: 'SELL', i: 'BTCUSD-PERP' },
          { d: '4611686018471467093', t: 1667320276193, p: '20439.5', q: '0.0244', s: 'SELL', i: 'BTCUSD-PERP' }
        ]
      }
    },
    {
      id: 1,
      method: 'subscribe',
      code: 0,
      result: {
        instrument_name: 'BTCUSD-PERP',
        subscription: 'funding.BTCUSD-PERP',
        channel: 'funding',
        data: [{ v: '0.000033504', t: 1727755145000 }]
      }
    },
    {
      id: 1,
      method: 'subscribe',
      code: 0,
      result: {
        instrument_name: 'BTCUSD-PERP',
        subscription: 'estimatedfunding.BTCUSD-PERP',
        channel: 'estimatedfunding',
        data: [{ v: '0.000052022', t: 1727755139000 }]
      }
    },
    {
      id: -1,
      method: 'subscribe',
      code: 0,
      result: {
        instrument_name: 'BTCUSD-PERP',
        subscription: 'estimatedfunding.BTCUSD-PERP',
        channel: 'estimatedfunding',
        data: [{ v: '0.000051820', t: 1727755199000 }]
      }
    },
    {
      id: -1,
      method: 'subscribe',
      code: 0,
      result: {
        instrument_name: 'BTCUSD-PERP',
        subscription: 'funding.BTCUSD-PERP',
        channel: 'funding',
        data: [{ v: '0.000051820', t: 1727755205000 }]
      }
    },
    {
      id: -1,
      method: 'subscribe',
      code: 0,
      result: {
        instrument_name: 'BTCUSD-PERP',
        subscription: 'estimatedfunding.BTCUSD-PERP',
        channel: 'estimatedfunding',
        data: [{ v: '0.000012248', t: 1727755259000 }]
      }
    },
    // Sent right after subscribing on 2026-12-01, shortened to two trades. They were made before the subscription.
    {
      id: 1,
      method: 'subscribe',
      code: 0,
      result: {
        instrument_name: 'STX_USD',
        subscription: 'trade.STX_USD',
        channel: 'trade',
        data: [
          { d: '1796082699131979709', t: 1796082699131, p: '0.2626', q: '16.8', s: 'BUY', i: 'STX_USD', m: '4611686018432117330' },
          { d: '1796082476342577892', t: 1796082476342, p: '0.2637', q: '37.8', s: 'SELL', i: 'STX_USD', m: '4611686018432117329' }
        ]
      }
    },
    {
      id: -1,
      method: 'subscribe',
      code: 0,
      result: {
        instrument_name: 'STX_USD',
        subscription: 'trade.STX_USD',
        channel: 'trade',
        data: [{ d: '1796083203038780103', t: 1796083203038, p: '0.2632', q: '4.6', s: 'BUY', i: 'STX_USD', m: '4611686018432117331' }]
      }
    }
  ]

  const cryptoComMapper = createMapper('crypto-com')

  for (const message of messages) {
    const mappedMessages = cryptoComMapper.map(message, new Date('2021-05-22T00:00:59.4642130Z'))
    snapshot(mappedMessages)
  }

  const priceOnly = {
    code: 0,
    method: 'subscribe',
    result: {
      instrument_name: 'AR_USDC',
      subscription: 'ticker.AR_USDC',
      channel: 'ticker',
      data: [
        {
          i: 'AR_USDC',
          b: 0,
          k: 34.549,
          a: 10.38,
          t: 1667262660046,
          v: 2495.432,
          vv: 25902.594,
          h: 10.476,
          l: 9.921,
          c: -0.023,
          pc: -0.221
        }
      ]
    }
  }
  snapshot(cryptoComMapper.map(priceOnly, new Date('2022-11-01T00:31:00.1788043Z')))

  const withSizes = {
    id: -1,
    code: 0,
    method: 'subscribe',
    result: {
      channel: 'ticker',
      instrument_name: 'MBL_BTC',
      subscription: 'ticker.MBL_BTC',
      id: -1,
      data: [
        {
          h: '0.0000001609',
          l: '0.000000151',
          a: '0.00000015414',
          c: '-0.0163',
          b: null,
          bs: '0',
          k: '0.00000015414',
          ks: '500',
          i: 'MBL_BTC',
          v: '1391907',
          vv: '4013.92',
          oi: '0',
          t: 1667320285735
        }
      ]
    }
  }
  snapshot(cryptoComMapper.map(withSizes, new Date('2022-11-01T16:31:25.7377421Z')))
})

test('map kucoin messages', () => {
  const messages = [
    {
      id: '1545910590801',
      type: 'pong'
    },
    {
      id: 'hQvf8jkno',
      type: 'welcome'
    },
    {
      id: '1545910660739',
      type: 'ack'
    },
    {
      type: 'message',
      topic: '/market/match:BTC-USDT',
      subject: 'trade.l3match',
      data: {
        symbol: 'BTC-USDT',
        side: 'sell',
        type: 'match',
        makerOrderId: '62fadde41add68000167fb58',
        sequence: '1636276321894',
        size: '0.00001255',
        price: '24093.9',
        takerOrderId: '62faddfff0476c0001c86c71',
        time: '1660608000026914990',
        tradeId: '62fade002e113d292303a18b'
      }
    },
    {
      type: 'message',
      topic: '/market/match:LMR-BTC',
      subject: 'trade.l3match',
      data: {
        makerOrderId: '62fabfc195e86000013e41cb',
        price: '0.000001094',
        sequence: '455391760226305',
        side: 'sell',
        size: '12.9629',
        symbol: 'LMR-BTC',
        takerOrderId: '62faddff90bdf400011fa69a',
        time: '1660608000023000000',
        tradeId: '455391760226305',
        type: 'match'
      }
    },
    {
      type: 'message',
      topic: '/market/match:XRP-USDT',
      subject: 'trade.l3match',
      data: {
        symbol: 'XRP-USDT',
        side: 'sell',
        type: 'match',
        makerOrderId: '62fade211f0caa0001b28594',
        sequence: '1622936939836',
        size: '66.5603',
        price: '0.37587',
        takerOrderId: '62fade217f3d2500012367c5',
        time: '1660608033110362773',
        tradeId: '62fade212e113d325d5cf21d'
      }
    },
    {
      type: 'message',
      topic: '/market/ticker:APE3S-USDT',
      subject: 'trade.ticker',
      data: {
        bestAsk: '0.9052',
        bestAskSize: '404.3024',
        bestBid: '0.9027',
        bestBidSize: '202.2365',
        price: '0.909',
        sequence: '1653547330151',
        size: '53.4976',
        time: 1660608019966
      }
    },
    {
      type: 'message',
      topic: '/market/level2:BTC-USDT',
      subject: 'trade.l2update',
      data: {
        sequenceStart: 1636276321877,
        symbol: 'BTC-USDT',
        changes: { asks: [['0', '0', '1636276321877']], bids: [] },
        sequenceEnd: 1636276321877
      }
    },
    {
      type: 'message',
      topic: '/market/level2:BTC-USDT',
      subject: 'trade.l2update',
      data: {
        sequenceStart: 1636276324353,
        symbol: 'BTC-USDT',
        changes: { asks: [], bids: [['24081.2', '0.00265', '1636276324353']] },
        sequenceEnd: 1636276324353
      }
    },

    {
      type: 'message',
      topic: '/market/level2:BTC-USDT',
      subject: 'trade.l2update',
      data: {
        sequenceStart: 1636276324355,
        symbol: 'BTC-USDT',
        changes: { asks: [], bids: [['0', '0', '1636276324355']] },
        sequenceEnd: 1636276324355
      }
    },
    {
      type: 'message',
      topic: '/market/level2:BTC-USDT',
      subject: 'trade.l2update',
      data: {
        sequenceStart: 1636276324356,
        symbol: 'BTC-USDT',
        changes: { asks: [['0', '0', '1636276324356']], bids: [['12', '0.12', '1636276324356']] },
        sequenceEnd: 1636276324356
      }
    },
    {
      type: 'message',
      topic: '/market/level2:BTC-USDT',
      subject: 'trade.l2update',
      data: {
        sequenceStart: 1636276324361,
        symbol: 'BTC-USDT',
        changes: { asks: [['24088.8', '0', '1636276324361']], bids: [['0', '0', '1636276324361']] },
        sequenceEnd: 1636276324361
      }
    },
    {
      type: 'message',
      generated: true,
      topic: '/market/level2Snapshot:BTC-USDT',
      subject: 'trade.l2Snapshot',
      code: '200000',
      data: {
        time: 1660608003710,
        sequence: '1636276324355',
        bids: [
          ['24088.6', '7.07264171'],

          ['24046', '0.00007756']
        ],
        asks: [
          ['24088.7', '0.64205639'],
          ['24088.8', '0.15869352']
        ]
      }
    },
    {
      type: 'message',
      topic: '/market/level2:BTC-USDT',
      subject: 'trade.l2update',
      data: {
        sequenceStart: 1636276324362,
        symbol: 'BTC-USDT',
        changes: { asks: [['24088.8', '12', '1636276324361']], bids: [] },
        sequenceEnd: 1636276324363
      }
    },
    {
      type: 'message',
      topic: '/market/level2:BTC-USDT',
      subject: 'trade.l2update',
      data: {
        sequenceStart: 1636276324364,
        symbol: 'BTC-USDT',
        changes: { asks: [['0', '0', '1636276324361']], bids: [] },
        sequenceEnd: 1636276324365
      }
    },
    {
      type: 'message',
      topic: '/market/level2:BTC-USDT',
      subject: 'trade.l2update',
      data: {
        changes: { asks: [], bids: [['27309.8', '0.35127929', '8005280396']] },
        sequenceEnd: 1636276324363,
        sequenceStart: 1636276324364,
        symbol: 'BTC-USDT',
        time: 1685578980002
      }
    }
  ]

  const kucoinMapper = createMapper('kucoin', new Date('2022-08-16T00:00:00.4642130Z'))

  for (const message of messages) {
    const mappedMessages = kucoinMapper.map(message, new Date('2022-08-16T00:00:00.4642130Z'))
    snapshot(mappedMessages)
  }
})

test('map bitnomial messages', () => {
  const messages = [
    {
      ack_id: '7187577067767395784',
      asks: [
        [19010, 1],
        [19038, 1]
      ],
      bids: [[18835, 5]],
      symbol: 'BUSH23',
      timestamp: '2023-01-12T20:03:06.479197763Z',
      type: 'book'
    },

    {
      ack_id: '7187577067767395815',
      price: 18861,
      quantity: 0,
      side: 'Bid',
      symbol: 'BUIH23',
      timestamp: '2023-01-12T20:03:10.190357785Z',
      type: 'level'
    },
    {
      ack_id: '7187577067767395832',
      price: 19045,
      quantity: 5,
      side: 'Ask',
      symbol: 'BUSH23',
      timestamp: '2023-01-12T20:03:10.653716134Z',
      type: 'level'
    },
    {
      type: 'trade',
      ack_id: '7148460953766461527',
      price: 19000,
      quantity: 10,
      symbol: 'BUSZ2',
      taker_side: 'Bid',
      timestamp: '2022-09-28T16:06:39.022836179Z'
    }
  ]

  const bitnomialMapper = createMapper('bitnomial', new Date('2022-08-16T00:00:00.4642130Z'))

  for (const message of messages) {
    const mappedMessages = bitnomialMapper.map(message, new Date('2022-08-16T00:00:00.4642130Z'))
    snapshot(mappedMessages)
  }
})

test('map woo-x legacy messages', () => {
  const messages = [
    {
      topic: 'PERP_GALA_USDT@trade',
      ts: 1674431999995,
      data: { symbol: 'PERP_GALA_USDT', price: 0.048756, size: 4109, side: 'SELL', source: 1 }
    },
    {
      topic: 'SPOT_ETH_USDT@trade',
      ts: 1674135417986,
      data: { symbol: 'SPOT_ETH_USDT', price: 1522.45, size: 0.0516, side: 'SELL', source: 1 }
    },

    {
      topic: 'PERP_BTC_USDT@orderbookupdate',
      ts: 1674432000020,
      data: {
        symbol: 'PERP_BTC_USDT',
        prevTs: 1674432000030,
        asks: [[22712.7, 15.4675]],
        bids: [[22708.0, 4.503]]
      }
    },
    {
      id: 'PERP_BTC_USDT@orderbook',
      event: 'request',
      success: true,
      ts: 1674432000034,
      data: {
        symbol: 'PERP_BTC_USDT',
        ts: 1674432000020,
        asks: [
          [22712.7, 15.4675],
          [26772.1, 0.248]
        ],
        bids: [
          [22708.0, 4.503],
          [18555.0, 0.002]
        ]
      }
    },
    {
      topic: 'PERP_BTC_USDT@orderbookupdate',
      ts: 1674432000220,
      data: {
        symbol: 'PERP_BTC_USDT',
        prevTs: 1674432000020,
        asks: [
          [22712.7, 16.1625],
          [28462.5, 0.008]
        ],
        bids: [[22708.0, 4.284]]
      }
    },
    {
      topic: 'SPOT_ATOM_USDT@bbo',
      ts: 1674431999997,
      data: { symbol: 'SPOT_ATOM_USDT', ask: 13.33, askSize: 38.2, bid: 13.322, bidSize: 21.137 }
    },
    { topic: 'PERP_BTC_USDT@markprice', ts: 1674432000007, data: { symbol: 'PERP_BTC_USDT', price: 22711.11 } },
    {
      topic: 'PERP_BTC_USDT@estfundingrate',
      ts: 1674432059002,
      data: { symbol: 'PERP_BTC_USDT', fundingRate: 0.00000782, fundingTs: 1674435600005 }
    },
    { topic: 'SPOT_BTC_USDT@indexprice', ts: 1674432000024, data: { symbol: 'SPOT_BTC_USDT', price: 22708.44 } },
    {
      topic: 'PERP_BTC_USDT@trade',
      ts: 1674432059820,
      data: { symbol: 'PERP_BTC_USDT', price: 22703.97, size: 0.09, side: 'SELL', source: 0 }
    },
    { topic: 'PERP_BTC_USDT@openinterest', ts: 1674432013624, data: { symbol: 'PERP_BTC_USDT', openInterest: 83.2241 } }
  ]

  const localTimestamp = new Date('2023-01-23T00:00:00.464Z')
  const wooxMapper = createMapper('woo-x', localTimestamp)

  for (const message of messages) {
    const mappedMessages = wooxMapper.map(message, localTimestamp)
    snapshot(mappedMessages)
  }
})

test('map woo-x v3 messages', () => {
  const messages = [
    {
      topic: 'trade@PERP_ETH_USDT',
      ts: 1782770880002,
      data: { ts: 1782770879821, px: '1622.8', sx: '0.09', sd: 'SELL', src: 1, s: 'PERP_ETH_USDT' }
    },
    {
      topic: 'trade@SPOT_ETH_USDT',
      ts: 1782770880006,
      data: { ts: 1782770880005, px: '1622.6', sx: '0.02', sd: 'BUY', src: 1, s: 'SPOT_ETH_USDT' }
    },
    {
      topic: 'orderbookupdate@PERP_ETH_USDT@50',
      ts: 1782770880101,
      data: {
        s: 'PERP_ETH_USDT',
        prevTs: 1782770879850,
        ts: 1782770880100,
        asks: [['1622.8', '0.3']],
        bids: []
      }
    },
    {
      topic: 'orderbookupdate@PERP_ETH_USDT@50',
      ts: 1782770880120,
      generated: true,
      data: {
        s: 'PERP_ETH_USDT',
        ts: 1782770880000,
        asks: [
          ['1622.8', '0.2'],
          ['1623.0', '0.1']
        ],
        bids: [['1622.7', '0.4']]
      }
    },
    {
      topic: 'orderbookupdate@PERP_ETH_USDT@50',
      ts: 1782770880300,
      data: {
        s: 'PERP_ETH_USDT',
        prevTs: 1782770880000,
        ts: 1782770880300,
        asks: [['1622.8', '0']],
        bids: [['1622.6', '0.5']]
      }
    },
    {
      topic: 'bbo@PERP_ETH_USDT',
      ts: 1782770880005,
      data: { ts: 1782770880004, bp: '1622.7', bq: '0.4', ap: '1622.8', aq: '0.2', s: 'PERP_ETH_USDT' }
    },
    { topic: 'markprice@PERP_ETH_USDT', ts: 1782770880003, data: { ts: 1782770880000, px: '1622.9', s: 'PERP_ETH_USDT' } },
    { topic: 'indexprice@SPOT_ETH_USDT', ts: 1782770880004, data: { ts: 1782770880000, px: '1622.5', s: 'SPOT_ETH_USDT' } },
    { topic: 'openinterest@PERP_ETH_USDT', ts: 1782770880574, data: { ts: 1782770880570, oi: '95500', s: 'PERP_ETH_USDT' } },
    {
      topic: 'estfundingrate@PERP_ETH_USDT',
      ts: 1782770939003,
      data: { ts: 1782770939000, ft: 1782777600000, s: 'PERP_ETH_USDT', r: '0.00001181' }
    },
    {
      topic: 'trade@PERP_ETH_USDT',
      ts: 1782770940002,
      data: { ts: 1782770940001, px: '1622.8', sx: '0.01', sd: 'BUY', src: 0, s: 'PERP_ETH_USDT' }
    }
  ]

  const localTimestamp = new Date('2026-06-29T22:08:00.464Z')
  const wooxMapper = createMapper('woo-x', localTimestamp)

  for (const message of messages) {
    const mappedMessages = wooxMapper.map(message, localTimestamp)
    snapshot(mappedMessages)
  }
})

test('map binance-european-options messages', () => {
  const messages = [
    {
      stream: 'DOGE-231006-0.06-C@trade',
      data: {
        e: 'trade',
        E: 1696118408137,
        s: 'DOGE-231006-0.06-C',
        t: '15',
        p: '2.64',
        q: '0.01',
        b: '4647850284614262784',
        a: '4719907951072796672',
        T: 1696118408134,
        S: '-1'
      }
    },
    {
      stream: 'BTC-231001-27500-C@trade',
      data: {
        e: 'trade',
        E: 1696118425335,
        s: 'BTC-231001-27500-C',
        t: '144',
        p: '5',
        q: '0.1',
        b: '4674871954869534720',
        a: '4665864737475194880',
        T: 1696118425333,
        S: '1'
      }
    },
    {
      stream: 'BTC-231027-34000-C@depth100@100ms',
      data: {
        e: 'depth',
        E: 1696118400038,
        T: 1696118399082,
        s: 'BTC-231027-34000-C',
        u: 1925729,
        pu: 1925729,
        b: [['60', '7.31']],
        a: [
          ['65', '8.28'],
          ['70', '38.88']
        ]
      }
    },
    { stream: 'BTCUSDT@index', data: { e: 'index', E: 1696118400040, s: 'BTCUSDT', p: '26963.13461538' } },
    {
      stream: 'XRP@markPrice',
      data: [{ e: 'markPrice', E: 1696118400043, s: 'XRP-231006-0.44-C', mp: '7.949' }]
    },

    {
      stream: 'BTC-240927-25000-P@ticker',
      data: {
        e: '24hrTicker',
        E: 1696118400043,
        T: 1696118400000,
        s: 'BTC-240927-25000-P',
        o: '0',
        h: '0',
        l: '0',
        c: '0',
        V: '0',
        A: '0',
        P: '0',
        p: '0',
        Q: '0',
        F: '0',
        L: '0',
        n: 0,
        bo: '3000',
        ao: '3950',
        bq: '2.55',
        aq: '5.8',
        b: '0.3804034',
        a: '0.47609568',
        d: '-0.34807987',
        t: '-5.86856986',
        g: '0.00003213',
        v: '99.30558193',
        vo: '0.42824954',
        mp: '3475',
        hl: '6990',
        ll: '5',
        eep: '0'
      }
    },
    {
      stream: 'BTC@openInterest@240927',
      data: [{ e: 'openInterest', E: 1696118400046, s: 'BTC-240927-25000-P', o: '1.0', h: '0.0' }]
    },
    { stream: 'BTCUSDT@index', data: { e: 'index', E: 1696118413035, s: 'BTCUSDT', p: '26960.90703297' } },

    {
      stream: 'BTC@openInterest@240927',
      data: [{ e: 'openInterest', E: 1696118400046, s: 'BTC-240927-25000-P', o: '7.0', h: '0.0' }]
    },
    {
      stream: 'BTC-240927-25000-P@ticker',
      data: {
        e: '24hrTicker',
        E: 1696118448036,
        T: 1696118448000,
        s: 'BTC-240927-25000-P',
        o: '0',
        h: '0',
        l: '0',
        c: '0',
        V: '0',
        A: '0',
        P: '0',
        p: '0',
        Q: '0',
        F: '0',
        L: '0',
        n: 0,
        bo: '3000',
        ao: '3950',
        bq: '2.55',
        aq: '5.8',
        b: '0.38032115',
        a: '0.47601342',
        d: '-0.3481579',
        t: '-5.86741979',
        g: '0.00003214',
        v: '99.30504228',
        vo: '0.42816728',
        mp: '3475',
        hl: '6989',
        ll: '5',
        eep: '0'
      }
    }
  ]

  const mapper = createMapper('binance-european-options', new Date('2023-10-01T00:00:00.0816546Z'))

  for (const message of messages) {
    const mappedMessages = mapper.map(message, new Date('2023-10-01T00:00:00.0816546Z'))
    snapshot(mappedMessages)
  }
})

test('map binance-european-options messages v2', () => {
  const messages = [
    {
      stream: 'btc-251219-89000-c@optionTrade',
      data: {
        e: 'trade',
        E: 1765983420778,
        T: 1765983420778,
        s: 'BTC-251219-89000-C',
        t: 200,
        p: '1420.000',
        q: '1.54',
        X: 'MARKET',
        S: 'BUY',
        m: false
      }
    },
    {
      stream: 'btc-251218-89000-p@optionTrade',
      data: {
        e: 'trade',
        E: 1765983422509,
        T: 1765983422509,
        s: 'BTC-251218-89000-P',
        t: 18,
        p: '600.000',
        q: '3.90',
        X: 'MARKET',
        S: 'SELL',
        m: true
      }
    },
    {
      stream: 'eth-251219-3100-c@depth20@100ms',
      data: {
        e: 'depthUpdate',
        E: 1765983419936,
        T: 1765983419928,
        s: 'ETH-251219-3100-C',
        U: 121508743,
        u: 121509455,
        pu: 121508733,
        b: [
          ['16.6000', '150.23'],
          ['16.4000', '10.00']
        ],
        a: [
          ['18.8000', '70.00'],
          ['20.6000', '240.88']
        ]
      }
    },
    {
      stream: 'eth-251218-3100-c@bookTicker',
      data: {
        e: 'bookTicker',
        u: 121509445,
        s: 'ETH-251218-3100-C',
        b: '5.8000',
        B: '38.47',
        a: '6.4000',
        A: '96.37',
        T: 1765983419927,
        E: 1765983419927
      }
    },
    {
      stream: 'xrpusdt@optionMarkPrice',
      data: [
        {
          s: 'XRP-251219-2.05-P',
          mp: '19.0314',
          E: 1765983420260,
          e: 'markPrice',
          i: '1.96239445',
          P: '0.0000',
          bo: '0.0000',
          ao: '0.0000',
          bq: '0.00',
          aq: '0.00',
          b: '-1.0',
          a: '-1.0',
          hl: '34.2565',
          ll: '3.8062',
          vo: '2.6',
          rf: '0.0',
          d: '-0.56213899',
          t: '-0.04023754',
          g: '1.12832706',
          v: '0.00052941'
        }
      ]
    },
    {
      stream: 'btc-251219-89000-c@optionTicker',
      data: {
        e: '24hrTicker',
        E: 1765983420778,
        s: 'BTC-251219-89000-C',
        p: '695.000',
        P: '95.862',
        w: '636.186',
        c: '1420.000',
        Q: '1.54',
        o: '725.000',
        h: '1420.000',
        l: '235.000',
        v: '44.43',
        q: '28265.750',
        O: 1765899660000,
        C: 1765983420778,
        F: 94,
        L: 200,
        n: 107
      }
    },
    {
      stream: 'btcusdt@optionOpenInterest@251219',
      data: [
        {
          e: 'openInterest',
          E: 1765983420500,
          s: 'BTC-251219-89000-C',
          o: '123.45',
          h: '11025678.90'
        },
        {
          e: 'openInterest',
          E: 1765983420500,
          s: 'BTC-251218-89000-P',
          o: '67.89',
          h: '6070901.23'
        }
      ]
    },
    {
      stream: 'btcusdt@optionMarkPrice',
      data: [
        {
          s: 'BTC-251219-89000-C',
          mp: '1450.5',
          E: 1765983421000,
          e: 'markPrice',
          i: '104334.60217391',
          P: '0.0000',
          bo: '1440.0',
          ao: '1460.0',
          bq: '5.00',
          aq: '3.50',
          b: '0.85',
          a: '0.88',
          hl: '2000.0',
          ll: '500.0',
          vo: '0.86',
          rf: '0.0',
          d: '0.75',
          t: '-0.05',
          g: '0.002',
          v: '0.15'
        }
      ]
    }
  ]

  const mapper = createMapper('binance-european-options', new Date('2025-12-17T15:07:00.0816546Z'))

  for (const message of messages) {
    const mappedMessages = mapper.map(message, new Date('2025-12-17T15:07:00.0816546Z'))
    snapshot(mappedMessages)
  }
})

test('map okex-spreads messages', () => {
  const messages = [
    {
      arg: { channel: 'sprd-public-trades', sprdId: 'ETH-USD-SWAP_ETH-USD-240329' },
      data: [
        {
          sprdId: 'ETH-USD-SWAP_ETH-USD-240329',
          tradeId: '2102504804202430464',
          px: '64.9',
          sz: '13430',
          side: 'sell',
          ts: '1703155852033'
        }
      ]
    },
    {
      arg: { channel: 'sprd-books5', sprdId: 'BTC-USD-231229_BTC-USD-240329' },
      data: [
        {
          bids: [
            ['1314', '18100', '1'],
            ['1313.5', '50000', '1']
          ],
          asks: [['1328', '11000', '2']],
          ts: '1703155859507'
        }
      ]
    },
    {
      arg: { channel: 'sprd-bbo-tbt', sprdId: 'BTC-USD-SWAP_BTC-USD-231229' },
      data: [{ bids: [['168', '4000', '1']], asks: [['170.5', '14200', '1']], ts: '1703155859224' }]
    }
  ]

  const mapper = createMapper('okex-spreads', new Date('2023-12-22T00:00:00.0816546Z'))

  for (const message of messages) {
    const mappedMessages = mapper.map(message, new Date('2023-12-22T00:00:00.0816546Z'))
    snapshot(mappedMessages)
  }
})

test('map kucoin-futures messages', () => {
  const messages = [
    {
      topic: '/contractMarket/execution:SOLUSDTM',
      type: 'message',
      subject: 'match',
      sn: 1701197946092,
      data: {
        symbol: 'SOLUSDTM',
        sequence: 1701197946092,
        makerUserId: '654ddd2be2cf300001e6e012',
        side: 'sell',
        size: 10,
        price: '93.624',
        takerOrderId: '137974138147991552',
        takerUserId: '61dd97ead5fb7a00018a9af1',
        makerOrderId: '137972015297474560',
        tradeId: '1701197946092',
        ts: 1705708799998000000
      }
    },
    {
      topic: '/contractMarket/level2:MYROUSDTM',
      type: 'message',
      subject: 'level2',
      sn: 1705386314549,
      data: { sequence: 1705386314549, change: '0.21506,sell,0', timestamp: 1705708800010 }
    },
    {
      topic: '/contractMarket/level2:MYROUSDTM',
      type: 'message',
      subject: 'level2',
      sn: 1705411242392,
      data: { sequence: 1705411242392, change: '0.2166,sell,0', timestamp: 1705708800009 }
    },
    {
      topic: '/contractMarket/level2:MYROUSDTM',
      type: 'message',
      subject: 'level2',
      sn: 1705411242393,
      data: { sequence: 1705411242393, change: '0.20645,buy,1', timestamp: 1705708800010 }
    },
    {
      type: 'message',
      generated: true,
      topic: '/contractMarket/level2Snapshot:MYROUSDTM',
      subject: 'level2Snapshot',
      code: '200000',
      data: {
        sequence: 1705411242391,
        symbol: 'MYROUSDTM',
        bids: [[0.21557, 30]],
        asks: [[0.2166, 62]],
        ts: 1705881600412000000
      }
    },
    {
      topic: '/contractMarket/level2:MYROUSDTM',
      type: 'message',
      subject: 'level2',
      sn: 1705411242394,
      data: { sequence: 1705411242394, change: '0.3,buy,3', timestamp: 1705708800010 }
    },
    {
      topic: '/contractMarket/tickerV2:AUCTIONUSDTM',
      type: 'message',
      subject: 'tickerV2',
      sn: 1702237470700,
      data: {
        symbol: 'AUCTIONUSDTM',
        sequence: 1702237470700,
        bestBidSize: 260,
        bestBidPrice: '24.067',
        bestAskPrice: '24.08',
        bestAskSize: 250,
        ts: 1705708800078000000
      }
    },

    {
      topic: '/contract/details:XBTUSDTM',
      type: 'message',
      subject: 'contractDetails',
      generated: true,
      data: {
        symbol: 'XBTUSDTM',
        rootSymbol: 'USDT',
        type: 'FFWCSX',
        firstOpenDate: 1585555200000,
        baseCurrency: 'XBT',
        quoteCurrency: 'USDT',
        settleCurrency: 'USDT',
        maxOrderQty: 1000000,
        maxPrice: 1000000.0,
        lotSize: 1,
        tickSize: 0.1,
        indexPriceTickSize: 0.01,
        multiplier: 0.001,
        initialMargin: 0.008,
        maintainMargin: 0.004,
        maxRiskLimit: 25000,
        minRiskLimit: 25000,
        riskStep: 12500,
        makerFeeRate: 2.0e-4,
        takerFeeRate: 6.0e-4,
        takerFixFee: 0.0,
        makerFixFee: 0.0,
        isDeleverage: true,
        isQuanto: true,
        isInverse: false,
        markMethod: 'FairPrice',
        fairMethod: 'FundingRate',
        fundingBaseSymbol: '.XBTINT8H',
        fundingQuoteSymbol: '.USDTINT8H',
        fundingRateSymbol: '.XBTUSDTMFPI8H',
        indexSymbol: '.KXBTUSDT',
        settlementSymbol: '',
        status: 'Open',
        fundingFeeRate: 3.8e-5,
        predictedFundingFeeRate: 9.6e-5,
        fundingRateGranularity: 28800000,
        openInterest: '9295921',
        turnoverOf24h: 5.94135187191124e8,
        volumeOf24h: 15131.243,
        markPrice: 39995.94,
        indexPrice: 39999.2,
        lastTradePrice: 39996.6,
        nextFundingRateTime: 10561278,
        maxLeverage: 125,
        sourceExchanges: ['okex', 'binance', 'kucoin', 'bybit', 'bitget', 'bitmart', 'gateio'],
        premiumsSymbol1M: '.XBTUSDTMPI',
        premiumsSymbol8H: '.XBTUSDTMPI8H',
        fundingBaseSymbol1M: '.XBTINT',
        fundingQuoteSymbol1M: '.USDTINT',
        lowPrice: 38560.0,
        highPrice: 40253.0,
        priceChgPct: 0.0132,
        priceChg: 523.4
      }
    },
    {
      topic: '/contractMarket/execution:XBTUSDTM',
      type: 'message',
      subject: 'match',
      sn: 1728107666597,
      data: {
        symbol: 'XBTUSDTM',
        sequence: 1728107666597,
        makerUserId: '64c104280b64e30001557202',
        side: 'sell',
        size: 1,
        price: '39615',
        takerOrderId: '139484352366002178',
        takerUserId: '6508585da44dc2000175cb24',
        makerOrderId: '139484331675557890',
        tradeId: '1728107666597',
        ts: 1706068863101000000
      }
    },

    {
      topic: '/contract/instrument:XBTUSDTM',
      type: 'message',
      subject: 'funding.rate',
      data: { granularity: 60000, fundingRate: 0.000038, timestamp: 1706068800000 }
    },
    {
      topic: '/contract/instrument:XBTUSDTM',
      type: 'message',
      subject: 'mark.index.price',
      data: { markPrice: 39610.11, indexPrice: 39615.44, granularity: 1000, timestamp: 1706068801000 }
    },
    {
      topic: '/contract/instrument:XBTUSDTM',
      type: 'message',
      subject: 'funding.rate',
      data: { granularity: 28800000, fundingRate: 0.000039, timestamp: 1706068800000 }
    },
    {
      topic: '/contract/instrument:XBTUSDTM',
      type: 'message',
      subject: 'mark.index.price',
      data: { markPrice: 39612.67, indexPrice: 39618.0, granularity: 1000, timestamp: 1706068802000 }
    },
    {
      topic: '/contract/instrument:XBTUSDTM',
      type: 'message',
      subject: 'funding.rate',
      data: { granularity: 28800000, fundingRate: 0.000038, timestamp: 1706068800000 }
    },
    {
      topic: '/contract/instrument:XBTUSDTM',
      type: 'message',
      subject: 'funding.rate',
      data: { granularity: 60000, fundingRate: 0.000032, timestamp: 1706068800000 }
    },
    // Recorded on 2026-12-01. Divided by a million, this ts is slightly below the whole millisecond.
    {
      topic: '/contractMarket/execution:ORCLUSDTM',
      type: 'message',
      subject: 'match',
      sn: 1776444092913,
      data: {
        symbol: 'ORCLUSDTM',
        sequence: 1776444092913,
        side: 'buy',
        size: 59,
        price: '111.66',
        takerOrderId: '517031845653831680',
        makerOrderId: '517031845653766144',
        tradeId: '1776444092913',
        ts: 1796083199994000000
      }
    },
    {
      topic: '/contract/details:XBTUSDTM',
      type: 'message',
      subject: 'contractDetails',
      generated: true,
      data: {
        symbol: 'XBTUSDTM',
        type: 'FFWCSX',
        openInterest: '10336493',
        nextFundingRateTime: 28797079,
        nextFundingRateDateTime: 1796112000000
      }
    },
    {
      topic: '/contract/instrument:XBTUSDTM',
      type: 'message',
      subject: 'mark.index.price',
      data: { markPrice: 59590.06, indexPrice: 59621.04, granularity: 1000, timestamp: 1796083204000 }
    }
  ]

  const mapper = createMapper('kucoin-futures', new Date('2024-01-22T00:00:00.0816546Z'))

  for (const message of messages) {
    const mappedMessages = mapper.map(message, new Date('2024-01-22T00:00:00.0816546Z'))
    snapshot(mappedMessages)
  }
})

test('map dydx-v4 messages', () => {
  const messages = [
    {
      type: 'channel_data',
      connection_id: '2ddf629d-ee78-4cf3-8278-fe0900b59537',
      message_id: 99,
      id: 'AVAX-USD',
      channel: 'v4_trades',
      version: '2.1.0',
      contents: {
        trades: [
          {
            id: '0165e5e30000000200000002',
            size: '79.2',
            price: '25.22',
            side: 'BUY',
            createdAt: '2024-08-22T23:59:58.855Z',
            type: 'LIMIT'
          }
        ]
      }
    },
    {
      type: 'channel_data',
      connection_id: '3a2e4c0c-7579-4bf6-a570-e0979418bbe9',
      message_id: 424,
      id: 'BTC-USD',
      channel: 'v4_trades',
      version: '2.1.0',
      contents: {
        trades: [
          {
            id: '0165e5e40000000200000002',
            size: '0.002',
            price: '60397',
            side: 'BUY',
            createdAt: '2024-08-22T23:59:59.851Z',
            type: 'LIMIT'
          },
          {
            id: '014f495a0000000200000005',
            side: 'SELL',
            size: '3.9',
            price: '22.87',
            type: 'LIQUIDATED',
            createdAt: '2024-08-04T07:34:50.628Z'
          }
        ]
      }
    },
    {
      type: 'subscribed',
      connection_id: '67838890-75de-4bf3-a638-d7bcdea5f245',
      message_id: 7,
      channel: 'v4_orderbook',
      id: 'GRT-USD',
      contents: {
        bids: [{ price: '0.1547', size: '35520' }],
        asks: [{ price: '0.155', size: '3220' }]
      }
    },
    {
      type: 'channel_data',
      connection_id: '86052893-19bc-46c9-a1af-e9f5ff4f6572',
      message_id: 5814,
      id: 'GRT-USD',
      channel: 'v4_orderbook',
      version: '1.0.0',
      contents: { bids: [['11.21', '0']] }
    },
    {
      type: 'channel_data',
      connection_id: '86052893-19bc-46c9-a1af-e9f5ff4f6572',
      message_id: 5820,
      id: 'EGLD-USD',
      channel: 'v4_orderbook',
      version: '1.0.0',
      contents: { asks: [['66.12', '0']] }
    },
    {
      type: 'subscribed',
      connection_id: '3a2e4c0c-7579-4bf6-a570-e0979418bbe9',
      message_id: 17,
      channel: 'v4_markets',
      contents: {
        markets: {
          'BTC-USD': {
            clobPairId: '0',
            ticker: 'BTC-USD',
            status: 'ACTIVE',
            oraclePrice: '60387.51779',
            priceChange24H: '-782.58326',
            volume24H: '247515340.0835',
            trades24H: 73556,
            nextFundingRate: '0.00001351666666666667',
            initialMarginFraction: '0.05',
            maintenanceMarginFraction: '0.03',
            openInterest: '648.2389',
            atomicResolution: -10,
            quantumConversionExponent: -9,
            tickSize: '1',
            stepSize: '0.0001',
            stepBaseQuantums: 1000000,
            subticksPerTick: 100000,
            marketType: 'CROSS',
            openInterestLowerCap: '0',
            openInterestUpperCap: '0',
            baseOpenInterest: '648.4278'
          },
          'ETH-USD': {
            clobPairId: '1',
            ticker: 'ETH-USD',
            status: 'ACTIVE',
            oraclePrice: '2623.2521',
            priceChange24H: '-8.251913',
            volume24H: '214358009.6882',
            trades24H: 67980,
            nextFundingRate: '0.00001051666666666667',
            initialMarginFraction: '0.05',
            maintenanceMarginFraction: '0.03',
            openInterest: '15395.279',
            atomicResolution: -9,
            quantumConversionExponent: -9,
            tickSize: '0.1',
            stepSize: '0.001',
            stepBaseQuantums: 1000000,
            subticksPerTick: 100000,
            marketType: 'CROSS',
            openInterestLowerCap: '0',
            openInterestUpperCap: '0',
            baseOpenInterest: '15399.72'
          }
        }
      }
    },
    {
      type: 'channel_data',
      connection_id: '3a2e4c0c-7579-4bf6-a570-e0979418bbe9',
      message_id: 15871,
      channel: 'v4_markets',
      version: '1.0.0',
      contents: { trading: { 'ETH-USD': { id: '1', openInterest: '15398.406' } } }
    },
    {
      type: 'channel_data',
      connection_id: '3a2e4c0c-7579-4bf6-a570-e0979418bbe9',
      message_id: 15162,
      channel: 'v4_markets',
      version: '1.0.0',
      contents: {
        oraclePrices: {
          'ETH-USD': { oraclePrice: '2623.3521', effectiveAt: '2024-08-23T00:00:54.301Z', effectiveAtHeight: '23455252', marketId: 86 }
        }
      }
    }
  ]

  const mapper = createMapper('dydx-v4', new Date('2024-08-23T00:00:00.4985250Z'))

  for (const message of messages) {
    const mappedMessages = mapper.map(message, new Date('2024-08-23T00:00:00.4985250Z'))
    snapshot(mappedMessages)
  }
})

test('map dydx-v4 oracle prices only for markets with market data', () => {
  const localTimestamp = new Date('2026-10-02T09:24:27.798Z')
  const mapper = createMapper('dydx-v4', localTimestamp)
  const oraclePrices = {
    type: 'channel_data',
    connection_id: '40333891-880e-4062-8ad4-02d53385f245',
    message_id: 34143362,
    channel: 'v4_markets',
    version: '1.0.0',
    contents: {
      oraclePrices: {
        'USDT-USD': {
          oraclePrice: '0.999870016',
          effectiveAt: '2026-10-02T09:24:26.824Z',
          effectiveAtHeight: '107746002',
          marketId: 1000000
        },
        'ETH-USD': { oraclePrice: '4380.5', effectiveAt: '2026-10-02T09:24:26.824Z', effectiveAtHeight: '107746002', marketId: 1 }
      }
    }
  }
  const tradingUpdate = {
    type: 'channel_data',
    connection_id: '40333891-880e-4062-8ad4-02d53385f245',
    message_id: 34143363,
    channel: 'v4_markets',
    version: '1.0.0',
    contents: { trading: { 'ETH-USD': { nextFundingRate: '0.0000125' } } }
  }

  assert.deepEqual([...mapper.map(oraclePrices, localTimestamp)], [])
  const tickers = [...mapper.map(tradingUpdate, localTimestamp)] as any[]
  assert.equal(tickers.length, 1)
  assert.equal(tickers[0].symbol, 'ETH-USD')
  assert.equal(tickers[0].markPrice, 4380.5)
  assert.equal(tickers[0].fundingRate, 0.0000125)
})

test('ignore dydx-v4 markets in final settlement', () => {
  const localTimestamp = new Date('2026-10-17T12:08:09.293Z')
  // Recorded v4_markets snapshot; keep only relevant fields and markets.
  const snapshot = {
    type: 'subscribed',
    connection_id: '47328f9a-c969-4e6b-982b-ad4da3a5811c',
    message_id: 19,
    channel: 'v4_markets',
    contents: {
      markets: {
        'BTC-USD': {
          ticker: 'BTC-USD',
          status: 'ACTIVE',
          oraclePrice: '81464.40685',
          nextFundingRate: '0.000003140625',
          openInterest: '204.4022'
        },
        'MATIC-USD': {
          ticker: 'MATIC-USD',
          status: 'FINAL_SETTLEMENT',
          oraclePrice: '0.3932407381',
          nextFundingRate: '0',
          openInterest: '0'
        }
      }
    }
  }

  const mapped = createMapper('dydx-v4', localTimestamp).map(snapshot, localTimestamp)

  assert.deepEqual(
    mapped.map((ticker) => ticker.symbol),
    ['BTC-USD']
  )
})

test('ignore phemex zero prices', () => {
  const localTimestamp = new Date('2026-10-17T08:23:03Z')
  // Rows from recorded perp_market24h_pack_p snapshots; STARUSDT is from 2026-07-25 and XAIUSDT from 2026-09-02.
  const snapshot = {
    data: [
      ['ARXUSDT', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0'],
      ['STARUSDT', '0', '0', '0', '0', '0', '0', '0', '0.1505085', '0.15069', '0.00005', '0.00005', '0', '0'],
      ['XAIUSDT', '0.00778', '0.00778', '0.00778', '0.00778', '88378', '687.58084', '329290', '0', '0', '0', '0', '0', '1.65'],
      [
        'LSKUSDT',
        '0.19916',
        '0.20672',
        '0.1897',
        '0.19431',
        '3415465',
        '673317.67363',
        '2513383',
        '0.1946352',
        '0.1945',
        '0.00005',
        '0.00005',
        '0.1943',
        '0.19431'
      ]
    ],
    method: 'perp_market24h_pack_p.update',
    timestamp: 1792225382281873288,
    type: 'snapshot'
  }

  const mapped = createMapper('phemex', localTimestamp).map(snapshot, localTimestamp)

  assert.deepEqual(
    mapped.map((ticker) => [ticker.symbol, ticker.lastPrice, ticker.markPrice, ticker.indexPrice]),
    [
      ['STARUSDT', undefined, 0.15069, 0.1505085],
      ['XAIUSDT', 0.00778, undefined, undefined],
      ['LSKUSDT', 0.19431, 0.1945, 0.1946352]
    ]
  )
})

test('ignore phemex legacy market24h zero prices', () => {
  const localTimestamp = new Date('2023-09-15T12:00:00.4938271Z')
  // Recorded legacy market24h messages: LUNAOLDUSD (delisted, 2022-09-15), u100TRYBUSD (delisted Nov 2022, recorded
  // 2023-06-01 with default base fundingRate 10000 and empty book), and AAVEUSD (2023-09-15).
  const delisted = {
    market24h: {
      close: 0,
      fundingRate: 0,
      high: 0,
      indexPrice: 0,
      low: 0,
      markPrice: 0,
      open: 0,
      openInterest: 0,
      predFundingRate: 0,
      symbol: 'LUNAOLDUSD',
      turnover: 0,
      volume: 0
    },
    timestamp: 1663243206361327861
  }
  const delistedWithDefaultFunding = {
    market24h: {
      close: 0,
      fundingRate: 10000,
      high: 0,
      indexPrice: 0,
      low: 0,
      markPrice: 0,
      open: 0,
      openInterest: 0,
      predFundingRate: 10000,
      symbol: 'u100TRYBUSD',
      turnover: 0,
      volume: 0
    },
    timestamp: 1685577554553208854
  }
  const noTrades = {
    market24h: {
      close: 0,
      fundingRate: 0,
      high: 0,
      indexPrice: 547087,
      low: 0,
      markPrice: 0,
      open: 0,
      openInterest: 0,
      predFundingRate: 0,
      symbol: 'AAVEUSD',
      turnover: 0,
      volume: 0
    },
    timestamp: 1694779200450226492
  }

  const mapper = createMapper('phemex', localTimestamp)
  const mapped = [
    ...mapper.map(delisted, localTimestamp),
    ...mapper.map(delistedWithDefaultFunding, localTimestamp),
    ...mapper.map(noTrades, localTimestamp)
  ]

  assert.deepEqual(
    mapped.map((ticker) => [ticker.symbol, ticker.lastPrice, ticker.markPrice, ticker.indexPrice, ticker.openInterest]),
    [['AAVEUSD', undefined, undefined, 54.7087, 0]]
  )
})

test('map phemex spot amounts and prices with currency scales', () => {
  // Recorded messages, books cut to their first levels. The sSHIBUSDT trade equals the volumeEv change in Phemex's own
  // spot_market24h ticker; the 13:09 sREDUSDT trade is RedStone's first, before its 13:30 listTime.
  const messages = [
    {
      localTimestamp: new Date('2026-10-17T12:00:10.2621182Z'),
      message: { sequence: 27083468664, symbol: 'sSHIBUSDT', trades: [[1792238410209958259, 'Buy', 507, 660625000]], type: 'incremental' }
    },
    {
      localTimestamp: new Date('2023-06-01T12:00:00.9859800Z'),
      message: { sequence: 320265182, symbol: 'sUSDTTRY', trades: [[1685620800936824764, 'Buy', 213030, 16876100000]], type: 'incremental' }
    },
    {
      localTimestamp: new Date('2023-06-01T12:00:14.4469322Z'),
      message: {
        book: { asks: [[213250, 14261900000]], bids: [] },
        depth: 0,
        sequence: 320265215,
        symbol: 'sUSDTTRY',
        timestamp: 1685620807110302805,
        type: 'snapshot'
      }
    },
    {
      localTimestamp: new Date('2023-06-01T12:00:00.6076010Z'),
      message: {
        book: { asks: [[3485, 4530800000]], bids: [] },
        depth: 0,
        sequence: 4510473013,
        symbol: 'sREDUSDT',
        timestamp: 1685620800452538778,
        type: 'incremental'
      }
    },
    {
      localTimestamp: new Date('2025-03-06T13:09:15.5143498Z'),
      message: {
        sequence: 12441482889,
        symbol: 'sREDUSDT',
        trades: [[1741266555465747983, 'Buy', 83530000, 13526000000]],
        type: 'incremental'
      }
    },
    {
      localTimestamp: new Date('2025-06-01T12:00:37.3080059Z'),
      message: {
        book: {
          asks: [
            [36080000, 28116000000],
            [36090000, 55855000000],
            [36100000, 28102000000]
          ],
          bids: []
        },
        depth: 0,
        sequence: 15197432837,
        symbol: 'sREDUSDT',
        timestamp: 1748779237067041865,
        type: 'incremental'
      }
    }
  ]

  const mapped = messages.flatMap(({ message, localTimestamp }) => [...createMapper('phemex', localTimestamp).map(message, localTimestamp)])

  assert.deepEqual(
    mapped.map((item: any) =>
      item.type === 'trade'
        ? [item.symbol, item.price, item.amount]
        : [item.symbol, item.asks.map((level: any) => [level.price, level.amount])]
    ),
    [
      ['SSHIBUSDT', 0.00000507, 6606250],
      ['SUSDTTRY', 21.303, 168.761],
      ['SUSDTTRY', [[21.325, 142.619]]],
      ['SREDUSDT', [[0.00003485, 453080]]],
      ['SREDUSDT', 0.8353, 135.26],
      [
        'SREDUSDT',
        [
          [0.3608, 281.16],
          [0.3609, 558.55],
          [0.361, 281.02]
        ]
      ]
    ]
  )
})

test('map bitget messages', () => {
  const messages = [
    {
      action: 'update',
      arg: { instType: 'SPOT', channel: 'trade', instId: 'BTCUSDT' },
      data: [{ ts: '1730332858796', price: '72389.99', size: '0.001373', side: 'buy', tradeId: '1235671058980749319' }],
      ts: 1730332858805
    },
    { event: 'subscribe', arg: { instType: 'SPOT', channel: 'trade', instId: 'XAUTUSDT' } },
    {
      action: 'snapshot',
      arg: { instType: 'SPOT', channel: 'trade', instId: 'SNEKUSDT' },
      data: [{ ts: '1730332799292', price: '0.0010074', size: '23617.11', side: 'sell', tradeId: '1235670809402884097' }],
      ts: 1730332800338
    },
    {
      action: 'update',
      arg: { instType: 'SPOT', channel: 'trade', instId: 'RENDERUSDT' },
      data: [{ ts: '1730332859905', price: '4.987', size: '22.75', side: 'sell', tradeId: '1235671063632220170' }],
      ts: 1730332859917
    },
    { event: 'subscribe', arg: { instType: 'SPOT', channel: 'books', instId: 'LUMIAUSDT' } },
    {
      action: 'snapshot',
      arg: { instType: 'SPOT', channel: 'books', instId: 'BRETTUSDT' },
      data: [
        {
          asks: [
            ['0.09707', '1600.00'],
            ['0.09711', '511.87']
          ],
          bids: [['0.09694', '1213.91']],
          checksum: 0,
          ts: '1730332800391'
        }
      ],
      ts: 1730332800436
    },
    {
      action: 'update',
      arg: { instType: 'SPOT', channel: 'books', instId: 'LMWRUSDT' },
      data: [{ asks: [], bids: [['0.12306', '3326.85']], checksum: 1073441524, ts: '1730332859981' }],
      ts: 1730332859983
    },
    {
      action: 'snapshot',
      arg: { instType: 'SPOT', channel: 'books1', instId: 'BTCUSDC' },
      data: [{ asks: [['72377.25', '0.00408']], bids: [['72354.67', '1.16460']], checksum: 0, ts: '1730332859984' }],
      ts: 1730332859985
    },
    {
      action: 'snapshot',
      arg: { instType: 'SPOT', channel: 'books15', instId: 'MANTAUSDT' },
      data: [
        {
          asks: [['0.7146', '7.03']],
          bids: [['0.7139', '20.98']],
          checksum: 0,
          ts: '1730963759993'
        }
      ],
      ts: 1730963759994
    },
    // Recorded, newest trade first
    {
      action: 'update',
      arg: { instType: 'SPOT', channel: 'trade', instId: 'BTCUSDT' },
      data: [
        { ts: '1764597705823', price: '86035.00', size: '0.000026', side: 'sell', tradeId: '1379388243925143552' },
        { ts: '1764597705820', price: '86035.57', size: '0.010000', side: 'sell', tradeId: '1379388243912560665' }
      ],
      ts: 1764597705830
    }
  ]
  const mapper = createMapper('bitget', new Date('2024-08-23T00:00:00.4985250Z'))

  for (const message of messages) {
    const mappedMessages = mapper.map(message, new Date('2024-08-23T00:00:00.4985250Z'))
    snapshot(mappedMessages)
  }
})

test('map bitget v3 messages', () => {
  const messages = [
    {
      action: 'update',
      arg: { instType: 'spot', topic: 'publicTrade', symbol: 'BTCUSDT' },
      data: [
        { i: '1432912488536195072', p: '76671.22', v: '0.001367', S: 'sell', T: '1777358880170', L: '1432912488536195073', isRPI: 'no' }
      ],
      ts: 1777358880172
    },
    {
      action: 'snapshot',
      arg: { instType: 'spot', topic: 'publicTrade', symbol: 'BTCUSDT' },
      data: [
        { i: '1432912488536195072', p: '76671.22', v: '0.001367', S: 'sell', T: '1777358880170', L: '1432912488536195073', isRPI: 'no' }
      ],
      ts: 1777358880172
    },
    {
      action: 'snapshot',
      arg: { instType: 'spot', topic: 'books', symbol: 'BTCUSDT' },
      data: [
        {
          a: [
            ['76794.01', '1.049783'],
            ['76794.05', '0.002881']
          ],
          b: [
            ['76794', '0.062194'],
            ['76793', '0.000032']
          ],
          checksum: 0,
          seq: 451275591390,
          pseq: 0,
          ts: '1777362656332'
        }
      ],
      ts: 1777362656336
    },
    {
      action: 'update',
      arg: { instType: 'spot', topic: 'books', symbol: 'BTCUSDT' },
      data: [
        {
          a: [
            ['76679.99', '0'],
            ['76681.49', '0.026085']
          ],
          b: [
            ['76646.9', '0.03914'],
            ['76439.78', '0']
          ],
          checksum: 1153969492,
          seq: 451057502090,
          pseq: 451057497631,
          ts: '1777358880011'
        }
      ],
      ts: 1777358880013
    },
    {
      action: 'snapshot',
      arg: { instType: 'spot', topic: 'books1', symbol: 'BTCUSDT' },
      data: [{ a: [['76671.23', '0.41581']], b: [['76671.22', '0.531211']], checksum: 0, seq: 451057506670, pseq: 0, ts: '1777358880105' }],
      ts: 1777358880106
    }
  ]
  const mapper = createMapper('bitget', new Date('2026-04-28T00:00:00.000Z'))

  for (const message of messages) {
    const mappedMessages = mapper.map(message, new Date('2026-04-28T00:00:00.000Z'))
    snapshot(mappedMessages)
  }
})

test('map bitget-futures messages', () => {
  const messages = [
    { event: 'subscribe', arg: { instType: 'USDT-FUTURES', channel: 'trade', instId: 'LTCUSDT' } },
    { event: 'subscribe', arg: { instType: 'USDC-FUTURES', channel: 'trade', instId: 'BTCPERP' } },
    {
      action: 'update',
      arg: { instType: 'COIN-FUTURES', channel: 'trade', instId: 'DOGEUSD' },
      data: [{ ts: '1730332859962', price: '0.168385', size: '447', side: 'buy', tradeId: '1235671063871070209' }],
      ts: 1730332859979
    },
    {
      action: 'snapshot',
      arg: { instType: 'USDT-FUTURES', channel: 'books', instId: 'BELUSDT' },
      data: [
        {
          asks: [['0.5426', '51']],
          bids: [
            ['0.5420', '468'],
            ['0.5419', '1576']
          ],
          checksum: 0,
          ts: '1730332800303'
        }
      ],
      ts: 1730332800315
    },
    {
      action: 'update',
      arg: { instType: 'USDT-FUTURES', channel: 'books', instId: 'AXSUSDT' },
      data: [
        {
          asks: [['5.085', '144.6']],
          bids: [['5.081', '536.2']],
          checksum: -1258619028,
          ts: '1730332859988'
        }
      ],
      ts: 1730332859991
    },
    {
      action: 'snapshot',
      arg: { instType: 'USDT-FUTURES', channel: 'books1', instId: 'ADAUSDT' },
      data: [{ asks: [['0.3555', '10230']], bids: [['0.3553', '112096']], checksum: 0, ts: '1730332859988' }],
      ts: 1730332859989
    },
    { event: 'subscribe', arg: { instType: 'USDT-FUTURES', channel: 'ticker', instId: 'BTCUSDT' } },
    {
      action: 'snapshot',
      arg: { instType: 'USDT-FUTURES', channel: 'ticker', instId: 'STORJUSDT' },
      data: [
        {
          instId: 'STORJUSDT',
          lastPr: '0.4706',
          bidPr: '0.4705',
          askPr: '0.4708',
          bidSz: '1367.3',
          askSz: '2535.3',
          open24h: '0.4737',
          high24h: '0.4784',
          low24h: '0.463',
          change24h: '-0.01569',
          fundingRate: '0.0001',
          nextFundingTime: '1730361600000',
          markPrice: '0.4705',
          indexPrice: '0.47080586',
          holdingAmount: '8572031.1',
          baseVolume: '2878355.9',
          quoteVolume: '1355483.45089',
          openUtc: '0.4706',
          symbolType: '1',
          symbol: 'STORJUSDT',
          deliveryPrice: '0',
          ts: '1730332823155'
        }
      ],
      ts: 1730332823157
    },
    {
      action: 'snapshot',
      arg: { instType: 'COIN-FUTURES', channel: 'ticker', instId: 'BTCUSDZ24' },
      data: [
        {
          instId: 'BTCUSDZ24',
          lastPr: '73733.7',
          bidPr: '73737.6',
          askPr: '73742.1',
          bidSz: '0.246',
          askSz: '0.094',
          open24h: '73465.6',
          high24h: '74358.2',
          low24h: '72872.2',
          change24h: '-0.00612',
          fundingRate: '0',
          nextFundingTime: '0',
          markPrice: '73731.8',
          indexPrice: '72327.926666',
          holdingAmount: '57.714',
          baseVolume: '21.427',
          quoteVolume: '1579692.8012',
          openUtc: '73731.0',
          symbolType: '2',
          symbol: 'BTCUSDZ24',
          ts: '1730332823217'
        }
      ],
      ts: 1730332823221
    },
    {
      action: 'snapshot',
      arg: { instType: 'USDT-FUTURES', channel: 'books1', instId: 'AQTUSDT' },
      data: [{ asks: [['1.4138', '4.58']], bids: [], checksum: 0, ts: '1730860330169' }],
      ts: 1730860330170
    },
    {
      action: 'snapshot',
      arg: { instType: 'USDT-FUTURES', channel: 'books15', instId: 'YGGUSDT' },
      data: [
        {
          asks: [
            ['0.47256', '641.4443'],
            ['0.47257', '3074.3765'],

            ['0.47377', '2677.5600']
          ],
          bids: [['0.47242', '18.7835']],
          checksum: 0,
          ts: '1730963759972'
        }
      ],
      ts: 1730963759998
    }
  ]

  const mapper = createMapper('bitget-futures', new Date('2024-08-23T00:00:00.4985250Z'))

  for (const message of messages) {
    const mappedMessages = mapper.map(message, new Date('2024-08-23T00:00:00.4985250Z'))
    snapshot(mappedMessages)
  }
})

test('map bitget-futures v3 messages', () => {
  const messages = [
    {
      action: 'update',
      arg: { instType: 'usdt-futures', topic: 'publicTrade', symbol: 'BTCUSDT' },
      data: [{ i: '1432912492051054592', p: '76631.3', v: '0.01', S: 'buy', T: '1777358881008', L: '1432912492051054593', isRPI: 'no' }],
      ts: 1777358881009
    },
    {
      action: 'snapshot',
      arg: { instType: 'usdt-futures', topic: 'publicTrade', symbol: 'BTCUSDT' },
      data: [{ i: '1432912492051054592', p: '76631.3', v: '0.01', S: 'buy', T: '1777358881008', L: '1432912492051054593', isRPI: 'no' }],
      ts: 1777358881009
    },
    {
      action: 'snapshot',
      arg: { instType: 'usdt-futures', topic: 'books', symbol: 'BTCUSDT' },
      data: [
        {
          a: [
            ['76742.9', '4.2465'],
            ['76743', '0.0001']
          ],
          b: [
            ['76742.8', '2.8986'],
            ['76742.7', '0.0001']
          ],
          checksum: 0,
          seq: 483814309734,
          pseq: 0,
          ts: '1777362657614'
        }
      ],
      ts: 1777362657617
    },
    {
      action: 'update',
      arg: { instType: 'usdt-futures', topic: 'books', symbol: 'BTCUSDT' },
      data: [
        {
          a: [
            ['76642', '0'],
            ['76642.1', '0']
          ],
          b: [
            ['76598.9', '0.0783'],
            ['76596.4', '0']
          ],
          checksum: -431745958,
          seq: 483415085712,
          pseq: 483415077719,
          ts: '1777358880000'
        }
      ],
      ts: 1777358880001
    },
    {
      action: 'snapshot',
      arg: { instType: 'usdt-futures', topic: 'books1', symbol: 'BTCUSDT' },
      data: [{ a: [['76631.3', '8.8086']], b: [['76631.2', '0.9608']], checksum: 0, seq: 483415090019, pseq: 0, ts: '1777358880027' }],
      ts: 1777358880029
    },
    {
      action: 'snapshot',
      arg: { instType: 'usdt-futures', topic: 'ticker', symbol: 'BTCUSDT' },
      data: [
        {
          highPrice24h: '78237.7',
          lowPrice24h: '76414.5',
          openPrice24h: '77641',
          lastPrice: '76631.3',
          turnover24h: '2914473798.93323',
          volume24h: '37764.7894',
          bid1Price: '76631.2',
          ask1Price: '76631.3',
          bid1Size: '0.9608',
          ask1Size: '9.5716',
          price24hPcnt: '-0.013',
          indexPrice: '76671.4381686055379793',
          markPrice: '76631.3',
          fundingRate: '-0.00003',
          openInterest: '29539.3825',
          deliveryTime: '',
          deliveryStartTime: '',
          deliveryStatus: '',
          nextFundingTime: '1777363200000'
        }
      ],
      ts: 1777358880084
    },
    {
      action: 'update',
      arg: { instType: 'usdt-futures', topic: 'liquidation' },
      data: [
        { symbol: 'APEUSDT', side: 'buy', price: '0.1649', amount: '13.70319', ts: '1777358886549' },
        { symbol: 'IPUSDT', side: 'buy', price: '0.500280739469', amount: '143.330431857868', ts: '1777358876983' }
      ],
      ts: 1777358897167
    },
    // Recorded, newest trade first
    {
      action: 'update',
      arg: { instType: 'usdt-futures', topic: 'publicTrade', symbol: 'BTCUSDT' },
      data: [
        { i: '1511659577667239936', p: '60564.9', v: '0.0001', S: 'sell', T: '1796133649269', L: '1511659577667239937', isRPI: 'no' },
        { i: '1511659577663045632', p: '60565.2', v: '0.0007', S: 'sell', T: '1796133649268', L: '1511659577663045633', isRPI: 'no' }
      ],
      ts: 1796133649270
    }
  ]

  const mapper = createMapper('bitget-futures', new Date('2026-04-28T00:00:00.000Z'))

  for (const message of messages) {
    const mappedMessages = mapper.map(message, new Date('2026-04-28T00:00:00.000Z'))
    snapshot(mappedMessages)
  }
})
test('map coinbase-international messages', () => {
  const messages = [
    {
      sequence: 101,
      match_id: '374491378496831495',
      trade_price: '177.202',
      trade_qty: '3.584',
      aggressor_side: 'BUY',
      channel: 'MATCH',
      type: 'UPDATE',
      time: '2024-10-30T10:55:02.347Z',
      product_id: 'SOL-PERP'
    },
    {
      sequence: 81053124,
      bids: [['4.802', '58.5']],
      asks: [['6.66', '2969.1']],
      channel: 'LEVEL2',
      type: 'SNAPSHOT',
      time: '2024-11-07T00:00:00.015Z',
      product_id: 'TON-PERP'
    },
    {
      sequence: 111760281,
      changes: [['BUY', '0.3444', '15468']],
      channel: 'LEVEL2',
      type: 'UPDATE',
      time: '2024-11-07T00:00:59.974Z',
      product_id: 'CATI-PERP'
    },
    {
      sequence: 106920921,
      bid_price: '0.19717',
      bid_qty: '5116',
      ask_price: '0.19724',
      ask_qty: '6000',
      channel: 'LEVEL1',
      type: 'UPDATE',
      time: '2024-11-07T00:00:59.965Z',
      product_id: 'DOGE-PERP'
    },
    {
      sequence: 84533756,
      limit_up: '4.121',
      limit_down: '3.729',
      index_price: '3.925562264285714',
      mark_price: '3.927',
      settlement_price: '3.938',
      open_interest: '76677.9',
      channel: 'RISK',
      type: 'UPDATE',
      time: '2024-11-06T01:59:59.155Z',
      product_id: 'SOL-PERP'
    },

    {
      sequence: 64190393,
      funding_rate: '0.000005',
      is_final: false,
      channel: 'FUNDING',
      type: 'UPDATE',
      time: '2024-11-06T01:59:59.155Z',
      product_id: 'SOL-PERP'
    },
    {
      sequence: 90311075,
      funding_rate: '-0.000017',
      is_final: true,
      channel: 'FUNDING',
      type: 'UPDATE',
      time: '2024-11-06T02:00:00Z',
      product_id: 'SOL-PERP'
    },
    {
      sequence: 32,
      limit_up: '1.0888',
      limit_down: '0.9852',
      index_price: '1.03709828725',
      mark_price: '1.0344',
      settlement_price: '1.0409',
      channel: 'RISK',
      type: 'SNAPSHOT',
      time: '2024-10-31T09:36:02.342Z',
      product_id: 'APE-PERP'
    }
  ]

  const mapper = createMapper('coinbase-international', new Date('2024-08-23T00:00:00.4985250Z'))

  for (const message of messages) {
    const mappedMessages = mapper.map(message, new Date('2024-08-23T00:00:00.4985250Z'))
    snapshot(mappedMessages)
  }
})

test('map hyperliquid messages', () => {
  const messages = [
    {
      channel: 'trades',
      data: [
        {
          coin: 'FXS',
          side: 'A',
          px: '1.9008',
          sz: '10.5',
          time: 1730160015113,
          hash: '0xdde3d6b67214c97cb88704156eee8e016e010eb52dcf2a855bdaea517a5b45a9',
          tid: 611279506717453
        }
      ]
    },
    {
      channel: 'trades',
      data: [
        {
          coin: 'FXS',
          side: 'A',
          px: '1.9014',
          sz: '9.1',
          time: 1730160059558,
          hash: '0xebc3cc3fd23dac2eb64204156ef14a01e2005ddadaba6efe617eef218f1accc0',
          tid: 809065877559592
        }
      ]
    },
    {
      channel: 'trades',
      data: [
        {
          coin: 'BTC',
          side: 'B',
          px: '69997.0',
          sz: '0.38111',
          time: 1730160006192,
          hash: '0x40d169aa50ad8a32b44a04156eee0201d8002e5c6456b7c1ae175e381f73f9dd',
          tid: 1016375172059570
        },
        {
          coin: 'BTC',
          side: 'B',
          px: '69997.0',
          sz: '0.33458',
          time: 1730160006192,
          hash: '0x40d169aa50ad8a32b44a04156eee0201d8002e5c6456b7c1ae175e381f73f9dd',
          tid: 479312521152049
        },
        {
          coin: 'BTC',
          side: 'B',
          px: '69997.0',
          sz: '0.83613',
          time: 1730160006192,
          hash: '0x40d169aa50ad8a32b44a04156eee0201d8002e5c6456b7c1ae175e381f73f9dd',
          tid: 229986151112628
        }
      ]
    },
    {
      channel: 'trades',
      data: [
        {
          coin: 'BTC',
          side: 'B',
          px: '69998.0',
          sz: '0.00714',
          time: 1730160007572,
          hash: '0xb2628bf07a30ffa6267904156eee1801610085114d2758aec6a6784d14463055',
          tid: 696560709859024
        }
      ]
    },
    { channel: 'l2Book', data: { coin: 'SHIA', time: 1730160007687, levels: [[], []] } },

    {
      channel: 'l2Book',
      data: {
        coin: 'BANANA',
        time: 1730160007687,
        levels: [
          [
            { px: '59.8', sz: '3.4', n: 1 },
            { px: '59.778', sz: '1.6', n: 1 }
          ],
          [
            { px: '59.811', sz: '2.9', n: 1 },
            { px: '59.832', sz: '17.6', n: 1 }
          ]
        ]
      }
    },

    {
      channel: 'activeAssetCtx',
      data: {
        coin: 'MOODENG',
        ctx: {
          funding: '0.00004863',
          openInterest: '18617460.0',
          prevDayPx: '0.20296',
          dayNtlVlm: '7665220.55613',
          premium: '0.00008521',
          oraclePx: '0.1995',
          markPx: '0.19963',
          midPx: '0.19957',
          impactPxs: ['0.199517', '0.199725']
        }
      }
    },
    {
      channel: 'activeSpotAssetCtx',
      data: {
        coin: '@2',
        ctx: {
          prevDayPx: '0.000031',
          dayNtlVlm: '24629.86429498',
          markPx: '0.00005299',
          midPx: '0.00005307',
          circulatingSupply: '6879553815.3455801',
          coin: '@2'
        }
      }
    },
    {
      channel: 'bbo',
      data: {
        coin: '@162',
        time: 1750948919838,
        bbo: [
          { px: '0.97925', sz: '4144.6', n: 1 },
          { px: '0.97934', sz: '50.0', n: 1 }
        ]
      }
    },
    {
      channel: 'bbo',
      data: {
        coin: 'BTC',
        time: 1750948919838,
        bbo: [{ px: '107575.0', sz: '3.87947', n: 17 }]
      }
    }
  ]

  const mapper = createMapper('hyperliquid', new Date('2024-08-23T00:00:00.4985250Z'))

  for (const message of messages) {
    const mappedMessages = mapper.map(message, new Date('2024-08-23T00:00:00.4985250Z'))
    snapshot(mappedMessages)
  }
})

test('map hyperliquid recent-trades snapshots and delayed live trades', () => {
  const messages = [
    // recent-trades snapshot sent after subscribing, its trades have different times - should emit nothing
    {
      localTimestamp: '2025-06-01T11:22:13.1303934Z',
      message: {
        channel: 'trades',
        data: [
          {
            coin: '@174',
            side: 'A',
            px: '6.6',
            sz: '1.0',
            time: 1748543587420,
            hash: '0xcd36afc8739e46cb3a190424730c4601eb00ae72a6d4694c77c60e9334773459',
            tid: 1105490727896992
          },
          {
            coin: '@174',
            side: 'A',
            px: '6.6',
            sz: '4.0',
            time: 1748544445534,
            hash: '0x564620d6233573c59f9b042473381801cb00504ca0a839f6c37d1f208f477ecd',
            tid: 1058101789131812
          }
        ]
      }
    },
    // recent-trades snapshot of a single old block sent after subscribing - should emit nothing
    {
      localTimestamp: '2026-11-01T00:00:00.7353905Z',
      message: {
        channel: 'trades',
        data: [
          {
            coin: '@203',
            side: 'A',
            px: '1.0',
            sz: '25.0',
            time: 1759745111900,
            hash: '0xe65bc994da527905e7d5042cf17350020135007a755597d78a2474e7995652f0',
            tid: 164288228201404
          }
        ]
      }
    },
    // live trade received 13 s after its block - should be mapped
    {
      localTimestamp: '2025-10-01T17:26:15.0961626Z',
      message: {
        channel: 'trades',
        data: [
          {
            coin: '@210',
            side: 'A',
            px: '0.9485',
            sz: '1005.6',
            time: 1759339562513,
            hash: '0x0c57ee0fc4bcbfa20dd1042ca43fb80204c300f55fbfde74b020996283b0998c',
            tid: 933466204283953
          }
        ]
      }
    }
  ]

  const mapper = createMapper('hyperliquid', new Date('2025-06-01T11:22:13.1303934Z'))

  for (const { localTimestamp, message } of messages) {
    const mappedMessages = mapper.map(message, new Date(localTimestamp))
    snapshot(mappedMessages)
  }
})

test('map bullish trade messages', () => {
  const localTimestamp = new Date('2026-04-24T01:19:40.250Z')

  const messages = [
    // V1TAAnonymousTradeUpdate snapshot - recent-trade backfill should emit nothing
    {
      type: 'snapshot',
      dataType: 'V1TAAnonymousTradeUpdate',
      data: {
        symbol: 'AAVEUSDC',
        createdAtTimestamp: '1745457580200000000',
        publishedAtTimestamp: '1745457580201000000',
        trades: [
          {
            symbol: 'AAVEUSDC',
            tradeId: '100118000001462721',
            price: '94.008',
            quantity: '1.63639338',
            side: 'BUY',
            isTaker: true,
            createdAtTimestamp: '1745457580158000000',
            publishedAtTimestamp: '1745457580160000000',
            lastUpdatedTimestamp: '1745457580158000000',
            createdAtDatetime: '2026-04-24T01:19:40.158Z'
          },
          {
            symbol: 'AAVEUSDC',
            tradeId: '100118000001462722',
            price: '94.009',
            quantity: '0.125',
            side: 'SELL',
            isTaker: false,
            createdAtTimestamp: '1745457580159000000',
            publishedAtTimestamp: '1745457580161000000',
            lastUpdatedTimestamp: '1745457580159000000',
            createdAtDatetime: '2026-04-24T01:19:40.159Z'
          }
        ]
      }
    },
    // V1TAAnonymousTradeUpdate update - incremental trades with all taker side combinations
    {
      type: 'update',
      dataType: 'V1TAAnonymousTradeUpdate',
      data: {
        symbol: 'BTCUSD',
        createdAtTimestamp: '1745457580300000000',
        publishedAtTimestamp: '1745457580301000000',
        trades: [
          {
            symbol: 'BTCUSD',
            tradeId: '100118000001462723',
            price: '66250.5',
            quantity: '0.0042',
            side: 'BUY',
            isTaker: true,
            createdAtTimestamp: '1745457580258000000',
            publishedAtTimestamp: '1745457580260000000',
            lastUpdatedTimestamp: '1745457580258000000',
            createdAtDatetime: '2026-04-24T01:19:40.258Z'
          },
          {
            symbol: 'BTCUSD',
            tradeId: '100118000001462724',
            price: '66251.5',
            quantity: '0.0043',
            side: 'SELL',
            isTaker: true,
            createdAtTimestamp: '1745457580259000000',
            publishedAtTimestamp: '1745457580261000000',
            lastUpdatedTimestamp: '1745457580259000000',
            createdAtDatetime: '2026-04-24T01:19:40.259Z'
          },
          {
            symbol: 'BTCUSD',
            tradeId: '100118000001462725',
            price: '66252.5',
            quantity: '0.0044',
            side: 'BUY',
            isTaker: false,
            createdAtTimestamp: '1745457580260000000',
            publishedAtTimestamp: '1745457580262000000',
            lastUpdatedTimestamp: '1745457580260000000',
            createdAtDatetime: '2026-04-24T01:19:40.260Z'
          },
          {
            symbol: 'BTCUSD',
            tradeId: '100118000001462726',
            price: '66253.5',
            quantity: '0.0045',
            side: 'SELL',
            isTaker: false,
            createdAtTimestamp: '1745457580261000000',
            publishedAtTimestamp: '1745457580263000000',
            lastUpdatedTimestamp: '1745457580261000000',
            createdAtDatetime: '2026-04-24T01:19:40.261Z'
          }
        ]
      }
    },
    // Empty trade batch should emit nothing
    {
      type: 'update',
      dataType: 'V1TAAnonymousTradeUpdate',
      data: {
        symbol: 'BTCUSD',
        createdAtTimestamp: '1745457580400000000',
        publishedAtTimestamp: '1745457580401000000',
        trades: []
      }
    },
    // Non-trade Bullish message should not be handled by the trade mapper
    {
      type: 'update',
      dataType: 'V1TAHeartbeat',
      data: {
        message: 'heartbeat'
      }
    }
  ]

  const mapper = normalizeTrades('bullish', localTimestamp)

  for (const message of messages) {
    const mappedMessages = []
    if (mapper.canHandle(message)) {
      const mapped = mapper.map(message, localTimestamp)
      if (mapped) {
        mappedMessages.push(...mapped)
      }
    }
    snapshot(mappedMessages)
  }
})

test('map bullish order book messages', () => {
  const localTimestamp = new Date('2026-04-24T13:04:20.6363752Z')

  const messages = [
    // V1TALevel2 snapshot - initial order book state
    {
      type: 'snapshot',
      dataType: 'V1TALevel2',
      data: {
        timestamp: '1777035859490',
        bids: ['94.5190', '56.33894018', '94.4890', '53.70000000', '94.4670', '5.00000000', '94.4660', '1.08000000'],
        asks: ['94.9730', '6.08000000', '94.9840', '8.42081721', '94.9850', '53.70000000', '95.0780', '5.00000000'],
        publishedAtTimestamp: '1777035860092',
        datetime: '2026-04-24T13:04:19.490Z',
        sequenceNumberRange: [428371450, 428371450],
        symbol: 'AAVEUSDC'
      }
    },
    // V1TALevel2 update uses the same payload shape; no updates were present in the captured slices
    {
      type: 'update',
      dataType: 'V1TALevel2',
      data: {
        timestamp: '1777035859138',
        bids: ['0.2507', '11800.00000', '0.2506', '0.00000'],
        asks: ['0.2513', '9800.00000', '0.2514', '25000.00000'],
        publishedAtTimestamp: '1777035860092',
        datetime: '2026-04-24T13:04:19.138Z',
        sequenceNumberRange: [24919768, 24919769],
        symbol: 'ADAUSDC'
      }
    },
    // Empty book snapshot still emits an empty book_change snapshot
    {
      type: 'snapshot',
      dataType: 'V1TALevel2',
      data: {
        timestamp: '1777035859138',
        bids: [],
        asks: [],
        publishedAtTimestamp: '1777035860091',
        datetime: '2026-04-24T13:04:19.138Z',
        sequenceNumberRange: [4536455, 4536455],
        symbol: 'AAVEAUSD'
      }
    }
  ]

  const mapper = normalizeBookChanges('bullish', localTimestamp)

  for (const message of messages) {
    const mappedMessages = []
    if (mapper.canHandle(message)) {
      const mapped = mapper.map(message, localTimestamp)
      if (mapped) {
        mappedMessages.push(...mapped)
      }
    }
    snapshot(mappedMessages)
  }
})

test('map bullish book ticker messages', () => {
  const localTimestamp = new Date('2026-04-24T13:04:20.6363752Z')

  const messages = [
    // V1TALevel1 snapshot - real captured payload shape
    {
      type: 'snapshot',
      dataType: 'V1TALevel1',
      data: {
        timestamp: '1777035859490',
        bid: ['94.5190', '56.33894018'],
        ask: ['94.9730', '6.08000000'],
        publishedAtTimestamp: '1777035860092',
        datetime: '2026-04-24T13:04:19.490Z',
        sequenceNumber: '428371450',
        symbol: 'AAVEUSDC'
      }
    },
    // V1TALevel1 update - real captured payload shape
    {
      type: 'update',
      dataType: 'V1TALevel1',
      data: {
        timestamp: '1777035860138',
        bid: ['6.4290', '1.9840594'],
        ask: ['6.4310', '59.9788953'],
        publishedAtTimestamp: '1777035860223',
        datetime: '2026-04-24T13:04:20.138Z',
        sequenceNumber: '31788641',
        symbol: 'BONK1MUSDC'
      }
    },
    // Empty BBO snapshot should still emit a book_ticker with undefined price/amount values
    {
      type: 'snapshot',
      dataType: 'V1TALevel1',
      data: {
        timestamp: '1776928933990',
        bid: ['0.00000000', '0.00000000'],
        ask: ['0.00000000', '0.00000000'],
        publishedAtTimestamp: '1777035860091',
        datetime: '2026-04-23T07:22:13.990Z',
        sequenceNumber: '4433134',
        symbol: 'AAVEAUSD'
      }
    },
    // Non-L1 Bullish message should not be handled by the book ticker mapper
    {
      type: 'update',
      dataType: 'V1TAHeartbeat',
      data: {
        message: 'heartbeat'
      }
    }
  ]

  const mapper = normalizeBookTickers('bullish', localTimestamp)

  for (const message of messages) {
    const mappedMessages = []
    if (mapper.canHandle(message)) {
      const mapped = mapper.map(message, localTimestamp)
      if (mapped) {
        mappedMessages.push(...mapped)
      }
    }
    snapshot(mappedMessages)
  }
})

test('use local timestamp for malformed bullish order book timestamps', () => {
  const localTimestamp = new Date('2026-07-23T10:06:27.211Z')
  const level2Mapper = normalizeBookChanges('bullish', localTimestamp)
  const level1Mapper = normalizeBookTickers('bullish', localTimestamp)

  const level2Message = {
    type: 'snapshot',
    dataType: 'V1TALevel2',
    data: {
      symbol: 'SUSHIUSDC',
      bids: ['0.1698', '47633.28730000', '0.1695', '79388.81220000'],
      asks: ['0.1709', '127175.65100000'],
      sequenceNumberRange: [302108113, 302108113],
      datetime: '1970-01-01T00:29:44.801Z',
      timestamp: '1784801',
      publishedAtTimestamp: '1784801187053'
    }
  }
  const level1Message = {
    type: 'update',
    dataType: 'V1TALevel1',
    data: {
      symbol: 'SUSHIUSDC',
      bid: ['0.1698', '47633.28730000'],
      ask: ['0.1709', '127175.65100000'],
      sequenceNumber: '302108113',
      datetime: '1970-01-01T00:29:44.801Z',
      timestamp: '1784801',
      publishedAtTimestamp: '1784801187053'
    }
  }

  const level2Result = level2Mapper.map(level2Message, localTimestamp)
  const level1Result = level1Mapper.map(level1Message, localTimestamp)
  assert.ok(level2Result !== undefined)
  assert.ok(level1Result !== undefined)
  assert.strictEqual([...level2Result][0].timestamp, localTimestamp)
  assert.strictEqual([...level1Result][0].timestamp, localTimestamp)
})

test('map bullish derivative ticker messages', () => {
  const localTimestamp = new Date('2026-04-24T14:58:55.000Z')

  const messages = [
    // V1TAIndexPrice snapshot - stored and applied to later BTC derivative ticker messages
    {
      type: 'snapshot',
      dataType: 'V1TAIndexPrice',
      data: {
        price: '78032.2500',
        assetSymbol: 'BTC',
        updatedAtDatetime: '2026-04-24T14:58:50.000Z',
        updatedAtTimestamp: '1777042730000'
      }
    },
    // V1TATickerResponse perpetual snapshot - real captured payload shape
    {
      type: 'snapshot',
      dataType: 'V1TATickerResponse',
      data: {
        askVolume: '0.00640900',
        average: '78127.4250',
        baseVolume: '1304.82400234',
        bestAsk: '78029.6000',
        bestBid: '78029.5000',
        bidVolume: '0.07572695',
        change: '-195.5500',
        close: '78029.6500',
        createdAtTimestamp: '1777042734715',
        publishedAtTimestamp: '1777042734865',
        high: '78711.4873',
        last: '78029.6500',
        lastTradeDatetime: '2026-04-24T14:58:47.556Z',
        lastTradeSize: '0.00113772',
        low: '78029.6500',
        open: '78225.2000',
        percentage: '-0.25',
        quoteVolume: '101796974.7337',
        symbol: 'BTC-USDC-PERP',
        type: 'ticker',
        vwap: '78006.9952',
        currentPrice: '78029.6000',
        ammData: [],
        createdAtDatetime: '2026-04-24T14:58:54.715Z',
        markPrice: '78035.3950',
        fundingRate: '-0.001492',
        openInterest: '647.17244459',
        openInterestUSD: '50507926.2656',
        otcBaseVolume: '92.17200000'
      }
    },
    // V1TATickerResponse perpetual update - zero fundingRate/openInterest are valid values and clear cached non-zero values
    {
      type: 'update',
      dataType: 'V1TATickerResponse',
      data: {
        askVolume: '0.00640900',
        average: '78127.4250',
        baseVolume: '1304.82400234',
        bestAsk: '78029.6000',
        bestBid: '78029.5000',
        bidVolume: '0.07572695',
        change: '-195.5500',
        close: '78029.6500',
        createdAtTimestamp: '1777042735715',
        publishedAtTimestamp: '1777042735865',
        high: '78711.4873',
        last: '78029.6500',
        lastTradeDatetime: '2026-04-24T14:58:47.556Z',
        lastTradeSize: '0.00113772',
        low: '78029.6500',
        open: '78225.2000',
        percentage: '-0.25',
        quoteVolume: '101796974.7337',
        symbol: 'BTC-USDC-PERP',
        type: 'ticker',
        vwap: '78006.9952',
        currentPrice: '78029.6000',
        ammData: [],
        createdAtDatetime: '2026-04-24T14:58:55.715Z',
        markPrice: '78035.3950',
        fundingRate: '0.000000',
        openInterest: '0.00000000',
        openInterestUSD: '0.0000',
        otcBaseVolume: '92.17200000'
      }
    },
    // V1TATickerResponse dated future snapshot - no fundingRate field
    {
      type: 'snapshot',
      dataType: 'V1TATickerResponse',
      data: {
        askVolume: null,
        average: null,
        baseVolume: '0.00000000',
        change: '0.0000',
        close: null,
        createdAtTimestamp: '1777042731879',
        publishedAtTimestamp: '1777042734841',
        high: null,
        last: null,
        lastTradeDatetime: null,
        lastTradeSize: '0',
        low: null,
        open: null,
        percentage: '0.00',
        quoteVolume: '0.0000',
        symbol: 'BTC-USDC-20260426',
        type: 'ticker',
        vwap: null,
        currentPrice: '78104.8465',
        ammData: [],
        createdAtDatetime: '2026-04-24T14:58:51.879Z',
        markPrice: '78001.2667',
        openInterest: '0.00000000',
        openInterestUSD: '0.0000',
        otcBaseVolume: '0.00000000'
      }
    },
    // V1TAIndexPrice update - stored and applied to later BTC derivative ticker messages
    {
      type: 'update',
      dataType: 'V1TAIndexPrice',
      data: {
        price: '78040.5000',
        assetSymbol: 'BTC',
        updatedAtDatetime: '2026-04-24T14:58:55.000Z',
        updatedAtTimestamp: '1777042735000'
      }
    },
    // V1TATickerResponse perpetual update - uses the latest cached BTC index price
    {
      type: 'update',
      dataType: 'V1TATickerResponse',
      data: {
        askVolume: '0.00640900',
        average: '78127.4250',
        baseVolume: '1304.82400234',
        bestAsk: '78029.6000',
        bestBid: '78029.5000',
        bidVolume: '0.07572695',
        change: '-195.5500',
        close: '78029.6500',
        createdAtTimestamp: '1777042736715',
        publishedAtTimestamp: '1777042736865',
        high: '78711.4873',
        last: '78029.6500',
        lastTradeDatetime: '2026-04-24T14:58:47.556Z',
        lastTradeSize: '0.00113772',
        low: '78029.6500',
        open: '78225.2000',
        percentage: '-0.25',
        quoteVolume: '101796974.7337',
        symbol: 'BTC-USDC-PERP',
        type: 'ticker',
        vwap: '78006.9952',
        currentPrice: '78029.6000',
        ammData: [],
        createdAtDatetime: '2026-04-24T14:58:56.715Z',
        markPrice: '78035.3950',
        fundingRate: '0.000000',
        openInterest: '0.00000000',
        openInterestUSD: '0.0000',
        otcBaseVolume: '92.17200000'
      }
    },
    // Unrelated index price update should not emit derivative ticker messages
    {
      type: 'update',
      dataType: 'V1TAIndexPrice',
      data: {
        price: '1850.1000',
        assetSymbol: 'ETH',
        updatedAtDatetime: '2026-04-24T14:58:55.000Z',
        updatedAtTimestamp: '1777042735000'
      }
    },
    // Spot ticker should not be handled by the derivative ticker mapper
    {
      type: 'snapshot',
      dataType: 'V1TATickerResponse',
      data: {
        askVolume: '5.61187517',
        average: '93.6790',
        baseVolume: '4448.42894841',
        bestAsk: '93.5800',
        bestBid: '93.1320',
        bidVolume: '57.15536018',
        change: '0.7040',
        close: '94.0310',
        createdAtTimestamp: '1777042725522',
        publishedAtTimestamp: '1777042734821',
        high: '96.7090',
        last: '94.0310',
        lastTradeDatetime: '2026-04-24T13:34:13.426Z',
        lastTradeSize: '2.22800000',
        low: '91.3430',
        open: '93.3270',
        percentage: '0.75',
        quoteVolume: '419347.8185',
        symbol: 'AAVEUSDC',
        type: 'ticker',
        vwap: '94.2642',
        currentPrice: '127.6770',
        ammData: [],
        createdAtDatetime: '2026-04-24T14:58:45.522Z',
        otcBaseVolume: '0.00000000'
      }
    },
    // Bullish can publish empty ticker updates; they should be ignored by derivative ticker mapper
    {
      type: 'update',
      dataType: 'V1TATickerResponse',
      data: null
    }
  ]

  const mapper = normalizeDerivativeTickers('bullish', localTimestamp)

  snapshot(mapper.getFilters(['BTC-USDC-PERP', 'BTC-USDC-20260426']))

  for (const message of messages) {
    const mappedMessages = []
    if (mapper.canHandle(message)) {
      const mapped = mapper.map(message, localTimestamp)
      if (mapped) {
        mappedMessages.push(...mapped)
      }
    }
    snapshot(mappedMessages)
  }

  // A Spot pair has no index price to ask for
  snapshot(mapper.getFilters(['BTCUSDC']))
  snapshot(mapper.getFilters(['BTCUSDC', 'BTC-USDC-PERP']))
})

test('map bullish option summary messages', () => {
  const localTimestamp = new Date('2026-04-24T14:58:55.000Z')

  const messages = [
    // V1TAIndexPrice snapshot - stored and applied to later BTC option summary messages
    {
      type: 'snapshot',
      dataType: 'V1TAIndexPrice',
      data: {
        price: '78032.2500',
        assetSymbol: 'BTC',
        updatedAtDatetime: '2026-04-24T14:58:50.000Z',
        updatedAtTimestamp: '1777042730000'
      }
    },
    // V1TATickerResponse option snapshot - real captured payload shape
    {
      type: 'snapshot',
      dataType: 'V1TATickerResponse',
      data: {
        askVolume: null,
        average: null,
        baseVolume: '0.00000000',
        change: '0.0000',
        close: null,
        createdAtTimestamp: '1777042732219',
        publishedAtTimestamp: '1777042734841',
        high: null,
        last: null,
        lastTradeDatetime: null,
        lastTradeSize: '0',
        low: null,
        open: null,
        percentage: '0.00',
        quoteVolume: '0.0000',
        symbol: 'BTC-USDC-20260425-70000-C',
        type: 'ticker',
        vwap: null,
        currentPrice: null,
        ammData: null,
        createdAtDatetime: '2026-04-24T14:58:52.219Z',
        markPrice: '8133.6201',
        openInterest: '0.00000000',
        openInterestUSD: '0.0000',
        delta: '0.99981130',
        gamma: '0.00000030',
        theta: '-93.2574',
        vega: '0.0247',
        impliedVolatility: '0.7045',
        otcBaseVolume: '0.00000000'
      }
    },
    // V1TATickerResponse option snapshot - zero option mark/greeks are valid Bullish values
    {
      type: 'snapshot',
      dataType: 'V1TATickerResponse',
      data: {
        askVolume: null,
        average: null,
        baseVolume: '0.00000000',
        change: '0.0000',
        close: null,
        createdAtTimestamp: '1777042733219',
        publishedAtTimestamp: '1777042735841',
        high: null,
        last: null,
        lastTradeDatetime: null,
        lastTradeSize: '0',
        low: null,
        open: null,
        percentage: '0.00',
        quoteVolume: '0.0000',
        symbol: 'BTC-USDC-20260515-150000-C',
        type: 'ticker',
        vwap: null,
        currentPrice: null,
        ammData: null,
        createdAtDatetime: '2026-04-24T14:58:53.219Z',
        markPrice: '0.0000',
        openInterest: '0.00000000',
        openInterestUSD: '0.0000',
        delta: '0.00000000',
        gamma: '0.00000000',
        theta: '0.0000',
        vega: '0.0000',
        impliedVolatility: '0.6182',
        otcBaseVolume: '0.00000000'
      }
    },
    // V1TAIndexPrice update - stored and applied to later BTC option summary messages
    {
      type: 'update',
      dataType: 'V1TAIndexPrice',
      data: {
        price: '78040.5000',
        assetSymbol: 'BTC',
        updatedAtDatetime: '2026-04-24T14:58:55.000Z',
        updatedAtTimestamp: '1777042735000'
      }
    },
    // V1TATickerResponse option update - uses the latest cached BTC underlying price
    {
      type: 'update',
      dataType: 'V1TATickerResponse',
      data: {
        askVolume: null,
        average: null,
        baseVolume: '0.00000000',
        change: '0.0000',
        close: null,
        createdAtTimestamp: '1777042734219',
        publishedAtTimestamp: '1777042736841',
        high: null,
        last: null,
        lastTradeDatetime: null,
        lastTradeSize: '0',
        low: null,
        open: null,
        percentage: '0.00',
        quoteVolume: '0.0000',
        symbol: 'BTC-USDC-20260425-70000-C',
        type: 'ticker',
        vwap: null,
        currentPrice: null,
        ammData: null,
        createdAtDatetime: '2026-04-24T14:58:54.219Z',
        markPrice: '8133.6201',
        openInterest: '0.00000000',
        openInterestUSD: '0.0000',
        delta: '0.99981130',
        gamma: '0.00000030',
        theta: '-93.2574',
        vega: '0.0247',
        impliedVolatility: '0.7045',
        otcBaseVolume: '0.00000000'
      }
    },
    // Unrelated index price update should not emit option summary messages
    {
      type: 'update',
      dataType: 'V1TAIndexPrice',
      data: {
        price: '1850.1000',
        assetSymbol: 'ETH',
        updatedAtDatetime: '2026-04-24T14:58:55.000Z',
        updatedAtTimestamp: '1777042735000'
      }
    },
    // Perpetual ticker should not be handled by the option summary mapper
    {
      type: 'snapshot',
      dataType: 'V1TATickerResponse',
      data: {
        askVolume: '0.00640900',
        average: '78127.4250',
        baseVolume: '1304.82400234',
        bestAsk: '78029.6000',
        bestBid: '78029.5000',
        bidVolume: '0.07572695',
        change: '-195.5500',
        close: '78029.6500',
        createdAtTimestamp: '1777042734715',
        publishedAtTimestamp: '1777042734865',
        high: '78711.4873',
        last: '78029.6500',
        lastTradeDatetime: '2026-04-24T14:58:47.556Z',
        lastTradeSize: '0.00113772',
        low: '78029.6500',
        open: '78225.2000',
        percentage: '-0.25',
        quoteVolume: '101796974.7337',
        symbol: 'BTC-USDC-PERP',
        type: 'ticker',
        vwap: '78006.9952',
        currentPrice: '78029.6000',
        ammData: [],
        createdAtDatetime: '2026-04-24T14:58:54.715Z',
        markPrice: '78035.3950',
        fundingRate: '-0.001492',
        openInterest: '647.17244459',
        openInterestUSD: '50507926.2656',
        otcBaseVolume: '92.17200000'
      }
    },
    // Bullish can publish empty ticker updates; they should be ignored by option summary mapper
    {
      type: 'update',
      dataType: 'V1TATickerResponse',
      data: null
    }
  ]

  const mapper = normalizeOptionsSummary('bullish', localTimestamp)

  snapshot(mapper.getFilters(['BTC-USDC-20260425-70000-C']))

  for (const message of messages) {
    const mappedMessages = []
    if (mapper.canHandle(message)) {
      const mapped = mapper.map(message, localTimestamp)
      if (mapped) {
        mappedMessages.push(...mapped)
      }
    }
    snapshot(mappedMessages)
  }

  // A Spot pair has no index price to ask for
  snapshot(mapper.getFilters(['BTCUSDC']))
  snapshot(mapper.getFilters(['BTCUSDC', 'BTC-USDC-20260425-70000-C']))
})

test('map lighter trade messages', () => {
  const localTimestamp = new Date('2026-04-20T11:35:00.000Z')

  const messages = [
    // subscribed/trade — initial batch of recent trades (real captured message)
    {
      type: 'subscribed/trade',
      channel: 'trade:1',
      nonce: 10380968789,
      trades: [
        {
          trade_id: 18240999145,
          trade_id_str: '18240999145',
          tx_hash: '00000011bd66332a0000019dab062502000000000000000000000000000000000000000000000000',
          type: 'trade',
          market_id: 1,
          size: '0.00006',
          price: '75198.1',
          usd_amount: '4.511886',
          ask_id: 562952080517578,
          ask_id_str: '562952080517578',
          bid_id: 844422774647641,
          bid_id_str: '844422774647641',
          ask_client_id: 177669079961927,
          ask_client_id_str: '177669079961927',
          bid_client_id: 51630146860820,
          bid_client_id_str: '51630146860820',
          ask_account_id: 72056,
          bid_account_id: 27927,
          is_maker_ask: false,
          block_height: 218856170,
          timestamp: 1776690799874,
          taker_position_size_before: '0.00072',
          taker_entry_quote_before: '54.139644',
          taker_initial_margin_fraction_before: 200,
          maker_fee: 38,
          maker_position_size_before: '-60.95094',
          maker_entry_quote_before: '4581275.187585',
          maker_initial_margin_fraction_before: 500,
          transaction_time: 1776690799927875
        },
        {
          trade_id: 18240999144,
          trade_id_str: '18240999144',
          tx_hash: '00000011bd6633290000019dab062502000000000000000000000000000000000000000000000000',
          type: 'trade',
          market_id: 1,
          size: '0.00020',
          price: '75198.2',
          usd_amount: '15.039640',
          ask_id: 562952080517578,
          ask_id_str: '562952080517578',
          bid_id: 844422774647644,
          bid_id_str: '844422774647644',
          ask_client_id: 177669079961927,
          ask_client_id_str: '177669079961927',
          bid_client_id: 116325593583470,
          bid_client_id_str: '116325593583470',
          ask_account_id: 72056,
          bid_account_id: 27927,
          is_maker_ask: false,
          block_height: 218856170,
          timestamp: 1776690799874,
          taker_position_size_before: '0.00092',
          taker_entry_quote_before: '69.178434',
          taker_initial_margin_fraction_before: 200,
          maker_fee: 38,
          maker_position_size_before: '-60.95114',
          maker_entry_quote_before: '4581290.220250',
          maker_initial_margin_fraction_before: 500,
          transaction_time: 1776690799927846
        }
      ],
      liquidation_trades: [
        {
          trade_id: 18237797923,
          trade_id_str: '18237797923',
          tx_hash: '00000011bcbd1dfc0000019daad62ecd000000000000000000000000000000000000000000000000',
          type: 'liquidation',
          market_id: 1,
          size: '0.01664',
          price: '75602.8',
          usd_amount: '1258.030592',
          ask_id: 562952080068427,
          ask_id_str: '562952080068427',
          bid_id: 844422775101621,
          bid_id_str: '844422775101621',
          ask_client_id: 177668765669007,
          ask_client_id_str: '177668765669007',
          bid_client_id: 0,
          bid_client_id_str: '0',
          ask_account_id: 281474976626509,
          bid_account_id: 281474976600615,
          is_maker_ask: true,
          block_height: 218829719,
          timestamp: 1776687656653,
          taker_fee: 10000,
          taker_position_size_before: '-0.01664',
          taker_entry_quote_before: '1247.585664',
          taker_initial_margin_fraction_before: 200,
          taker_position_sign_changed: true,
          maker_fee: 39,
          maker_position_size_before: '-0.00015',
          maker_entry_quote_before: '11.282089',
          maker_initial_margin_fraction_before: 200,
          transaction_time: 1776687656681222,
          taker_allocated_margin_usdc_before: 25585360
        }
      ]
    },
    // update/trade — single incremental trade (real captured message)
    {
      type: 'update/trade',
      channel: 'trade:1',
      nonce: 10380969080,
      trades: [
        {
          trade_id: 18240999426,
          trade_id_str: '18240999426',
          tx_hash: '00000011bd6636f50000019dab062676000000000000000000000000000000000000000000000000',
          type: 'trade',
          market_id: 1,
          size: '0.00012',
          price: '75196.7',
          usd_amount: '9.023604',
          ask_id: 562952080517591,
          ask_id_str: '562952080517591',
          bid_id: 844422774647737,
          bid_id_str: '844422774647737',
          ask_client_id: 177669079994047,
          ask_client_id_str: '177669079994047',
          bid_client_id: 227191959496532,
          bid_client_id_str: '227191959496532',
          ask_account_id: 72056,
          bid_account_id: 27927,
          is_maker_ask: false,
          block_height: 218856174,
          timestamp: 1776690800246,
          taker_position_size_before: '0.00012',
          taker_entry_quote_before: '9.023274',
          taker_initial_margin_fraction_before: 200,
          taker_position_sign_changed: true,
          maker_fee: 38,
          maker_position_size_before: '-60.95034',
          maker_entry_quote_before: '4581230.089589',
          maker_initial_margin_fraction_before: 500,
          transaction_time: 1776690800252707
        }
      ],
      liquidation_trades: []
    },
    // update/trade — liquidation_trades only, no regular trades; nothing should be emitted
    {
      type: 'update/trade',
      channel: 'trade:1',
      nonce: 10380968790,
      trades: [],
      liquidation_trades: [
        {
          trade_id: 18237797923,
          trade_id_str: '18237797923',
          tx_hash: '00000011bcbd1dfc0000019daad62ecd000000000000000000000000000000000000000000000000',
          type: 'liquidation',
          market_id: 1,
          size: '0.01664',
          price: '75602.8',
          usd_amount: '1258.030592',
          ask_id: 562952080068427,
          ask_id_str: '562952080068427',
          bid_id: 844422775101621,
          bid_id_str: '844422775101621',
          ask_client_id: 177668765669007,
          ask_client_id_str: '177668765669007',
          bid_client_id: 0,
          bid_client_id_str: '0',
          ask_account_id: 281474976626509,
          bid_account_id: 281474976600615,
          is_maker_ask: true,
          block_height: 218829719,
          timestamp: 1776687656653,
          taker_fee: 10000,
          taker_position_size_before: '-0.01664',
          taker_entry_quote_before: '1247.585664',
          taker_initial_margin_fraction_before: 200,
          taker_position_sign_changed: true,
          maker_fee: 39,
          maker_position_size_before: '-0.00015',
          maker_entry_quote_before: '11.282089',
          maker_initial_margin_fraction_before: 200,
          transaction_time: 1776687656681222,
          taker_allocated_margin_usdc_before: 25585360
        }
      ]
    },
    // update/trade - Lighter sometimes omits liquidation_trades when there are no liquidation events
    {
      type: 'update/trade',
      channel: 'trade:1',
      nonce: 10380968791,
      trades: []
    },
    // Recorded, newest trade first
    {
      channel: 'trade:1',
      liquidation_trades: [
        {
          trade_id: 43018862416,
          trade_id_str: '43018862416',
          tx_hash: '00000025561608c0000001a232144704000000000000000000000000000000000000000000000000',
          type: 'liquidation',
          market_id: 1,
          market_symbol: 'BTC',
          market_kind: 'perps',
          size: '0.00500',
          price: '61123.0',
          usd_amount: '305.615000',
          ask_id: 562954072079277,
          ask_id_str: '562954072079277',
          bid_id: 844420754007726,
          bid_id_str: '844420754007726',
          ask_client_id: 25558595735623,
          ask_client_id_str: '25558595735623',
          bid_client_id: 0,
          bid_client_id_str: '0',
          ask_account_id: 281474976499586,
          bid_account_id: 726706,
          is_maker_ask: true,
          block_height: 409286601,
          timestamp: 1796136519428,
          taker_fee: 10000,
          taker_position_size_before: '-0.00500',
          taker_entry_quote_before: '302.855666',
          taker_initial_margin_fraction_before: 200,
          taker_position_sign_changed: true,
          maker_fee: 28,
          maker_position_size_before: '0.37412',
          maker_entry_quote_before: '22828.596042',
          maker_initial_margin_fraction_before: 400,
          transaction_time: 1796136519430948,
          taker_allocated_margin_usdc_before: 6211984,
          ask_order_version: 0,
          bid_order_version: 0
        },
        {
          trade_id: 43018862415,
          trade_id_str: '43018862415',
          tx_hash: '000000255616088a000001a232144704000000000000000000000000000000000000000000000000',
          type: 'liquidation',
          market_id: 1,
          market_symbol: 'BTC',
          market_kind: 'perps',
          size: '0.06756',
          price: '61118.4',
          usd_amount: '4129.159104',
          ask_id: 562954072079274,
          ask_id_str: '562954072079274',
          bid_id: 844420754007727,
          bid_id_str: '844420754007727',
          ask_client_id: 25558064303539,
          ask_client_id_str: '25558064303539',
          bid_client_id: 0,
          bid_client_id_str: '0',
          ask_account_id: 281474976499586,
          bid_account_id: 290975,
          is_maker_ask: true,
          block_height: 409286601,
          timestamp: 1796136519428,
          taker_fee: 10000,
          taker_position_size_before: '-0.20819',
          taker_entry_quote_before: '12553.033228',
          taker_initial_margin_fraction_before: 200,
          maker_fee: 28,
          maker_position_size_before: '0.44168',
          maker_entry_quote_before: '26951.069978',
          maker_initial_margin_fraction_before: 400,
          transaction_time: 1796136519429422,
          ask_order_version: 0,
          bid_order_version: 0
        }
      ],
      nonce: 29534196078,
      trades: [
        {
          trade_id: 43018862416,
          trade_id_str: '43018862416',
          tx_hash: '00000025561608c0000001a232144704000000000000000000000000000000000000000000000000',
          type: 'liquidation',
          market_id: 1,
          market_symbol: 'BTC',
          market_kind: 'perps',
          size: '0.00500',
          price: '61123.0',
          usd_amount: '305.615000',
          ask_id: 562954072079277,
          ask_id_str: '562954072079277',
          bid_id: 844420754007726,
          bid_id_str: '844420754007726',
          ask_client_id: 25558595735623,
          ask_client_id_str: '25558595735623',
          bid_client_id: 0,
          bid_client_id_str: '0',
          ask_account_id: 281474976499586,
          bid_account_id: 726706,
          is_maker_ask: true,
          block_height: 409286601,
          timestamp: 1796136519428,
          taker_fee: 10000,
          taker_position_size_before: '-0.00500',
          taker_entry_quote_before: '302.855666',
          taker_initial_margin_fraction_before: 200,
          taker_position_sign_changed: true,
          maker_fee: 28,
          maker_position_size_before: '0.37412',
          maker_entry_quote_before: '22828.596042',
          maker_initial_margin_fraction_before: 400,
          transaction_time: 1796136519430948,
          taker_allocated_margin_usdc_before: 6211984,
          ask_order_version: 0,
          bid_order_version: 0
        },
        {
          trade_id: 43018862415,
          trade_id_str: '43018862415',
          tx_hash: '000000255616088a000001a232144704000000000000000000000000000000000000000000000000',
          type: 'liquidation',
          market_id: 1,
          market_symbol: 'BTC',
          market_kind: 'perps',
          size: '0.06756',
          price: '61118.4',
          usd_amount: '4129.159104',
          ask_id: 562954072079274,
          ask_id_str: '562954072079274',
          bid_id: 844420754007727,
          bid_id_str: '844420754007727',
          ask_client_id: 25558064303539,
          ask_client_id_str: '25558064303539',
          bid_client_id: 0,
          bid_client_id_str: '0',
          ask_account_id: 281474976499586,
          bid_account_id: 290975,
          is_maker_ask: true,
          block_height: 409286601,
          timestamp: 1796136519428,
          taker_fee: 10000,
          taker_position_size_before: '-0.20819',
          taker_entry_quote_before: '12553.033228',
          taker_initial_margin_fraction_before: 200,
          maker_fee: 28,
          maker_position_size_before: '0.44168',
          maker_entry_quote_before: '26951.069978',
          maker_initial_margin_fraction_before: 400,
          transaction_time: 1796136519429422,
          ask_order_version: 0,
          bid_order_version: 0
        }
      ],
      type: 'update/trade'
    }
  ]

  const mapper = createMapper('lighter', localTimestamp)

  for (const message of messages) {
    const mappedMessages = mapper.map(message, localTimestamp)
    snapshot(mappedMessages)
  }
})

test('map lighter order book messages', () => {
  const localTimestamp = new Date('2026-04-20T11:35:00.000Z')

  const messages = [
    // subscribed/order_book — full snapshot (real captured message)
    {
      type: 'subscribed/order_book',
      channel: 'order_book:1',
      last_updated_at: 1776692222420103,
      offset: 52072043,
      timestamp: 1776692222437,
      order_book: {
        code: 0,
        asks: [
          { price: '75300.5', size: '0.08303' },
          { price: '75300.7', size: '0.00331' },
          { price: '75302.0', size: '0.13280' }
        ],
        bids: [
          { price: '75300.4', size: '0.00117' },
          { price: '75300.3', size: '0.00020' },
          { price: '75300.1', size: '0.00020' }
        ],
        offset: 52072043,
        nonce: 10382292136,
        last_updated_at: 1776692222420103,
        begin_nonce: 0
      }
    },
    // update/order_book — incremental delta (real captured message)
    {
      type: 'update/order_book',
      channel: 'order_book:1',
      last_updated_at: 1776692222467930,
      offset: 52072055,
      timestamp: 1776692222475,
      order_book: {
        code: 0,
        asks: [
          { price: '75300.5', size: '0.00000' },
          { price: '75300.7', size: '0.28364' },
          { price: '75313.9', size: '0.61855' }
        ],
        bids: [
          { price: '75300.6', size: '0.04881' },
          { price: '75295.7', size: '0.01993' },
          { price: '75294.3', size: '0.10792' }
        ],
        offset: 52072055,
        nonce: 10382292188,
        last_updated_at: 1776692222467930,
        begin_nonce: 10382292136
      }
    }
  ]

  const mapper = createMapper('lighter', localTimestamp)

  for (const message of messages) {
    const mappedMessages = mapper.map(message, localTimestamp)
    snapshot(mappedMessages)
  }
})

test('map lighter market stats messages', () => {
  const localTimestamp = new Date('2026-04-20T11:35:00.000Z')

  const messages = [
    // subscribed/market_stats — initial snapshot of all markets (real captured message)
    {
      type: 'subscribed/market_stats',
      channel: 'market_stats:all',
      timestamp: 1776694043429,
      market_stats: {
        '0': {
          symbol: 'ETH',
          market_id: 0,
          index_price: '2309.89',
          mark_price: '2308.86',
          mid_price: '2308.52',
          open_interest: '70209112.921092',
          open_interest_limit: '72057594037927936.000000',
          funding_clamp_small: '0.0500',
          funding_clamp_big: '4.0000',
          last_trade_price: '2308.57',
          current_funding_rate: '0.0011',
          funding_rate: '0.0003',
          funding_timestamp: 1776693600000,
          daily_base_token_volume: 185243.4448,
          daily_quote_token_volume: 424882918.347895,
          daily_price_low: 2250.75,
          daily_price_high: 2340.48,
          daily_price_change: -0.8647896637453895
        },
        '1': {
          symbol: 'BTC',
          market_id: 1,
          index_price: '75281.9',
          mark_price: '75241.1',
          mid_price: '75237.9',
          open_interest: '124496091.756091',
          open_interest_limit: '72057594037927936.000000',
          funding_clamp_small: '0.0500',
          funding_clamp_big: '4.0000',
          last_trade_price: '75232.0',
          current_funding_rate: '0.0012',
          funding_rate: '0.0008',
          funding_timestamp: 1776693600000,
          daily_base_token_volume: 9180.73357,
          daily_quote_token_volume: 686539466.320927,
          daily_price_low: 73688.4,
          daily_price_high: 76127,
          daily_price_change: -0.7606613942249353
        }
      }
    },
    // update/market_stats — incremental update, open_interest changed (real captured message)
    {
      type: 'update/market_stats',
      channel: 'market_stats:all',
      timestamp: 1776694043874,
      market_stats: {
        '0': {
          symbol: 'ETH',
          market_id: 0,
          index_price: '2309.89',
          mark_price: '2308.86',
          mid_price: '2308.40',
          open_interest: '70209098.837046',
          open_interest_limit: '72057594037927936.000000',
          funding_clamp_small: '0.0500',
          funding_clamp_big: '4.0000',
          last_trade_price: '2308.57',
          current_funding_rate: '0.0011',
          funding_rate: '0.0003',
          funding_timestamp: 1776693600000,
          daily_base_token_volume: 185243.4448,
          daily_quote_token_volume: 424882918.347895,
          daily_price_low: 2250.75,
          daily_price_high: 2340.48,
          daily_price_change: -0.8647896637453895
        },
        '1': {
          symbol: 'BTC',
          market_id: 1,
          index_price: '75281.9',
          mark_price: '75241.1',
          mid_price: '75237.8',
          open_interest: '124496030.810800',
          open_interest_limit: '72057594037927936.000000',
          funding_clamp_small: '0.0500',
          funding_clamp_big: '4.0000',
          last_trade_price: '75232.0',
          current_funding_rate: '0.0012',
          funding_rate: '0.0008',
          funding_timestamp: 1776693600000,
          daily_base_token_volume: 9180.73357,
          daily_quote_token_volume: 686539466.320927,
          daily_price_low: 73688.4,
          daily_price_high: 76127,
          daily_price_change: -0.7606613942249353
        }
      }
    }
  ]

  const mapper = createMapper('lighter', localTimestamp)

  for (const message of messages) {
    const mappedMessages = mapper.map(message, localTimestamp)
    snapshot(mappedMessages)
  }
})

test('ignore inactive Lighter market stats without dropping a new market before its first funding', () => {
  const localTimestamp = new Date('2026-09-23T00:00:01.167Z')
  // MKR/28 was still included in a recorded market_stats:all snapshot after the market became inactive.
  const message = {
    channel: 'market_stats:all',
    type: 'subscribed/market_stats',
    timestamp: 1790121601167,
    market_stats: {
      '28': {
        market_id: 28,
        index_price: '0.00',
        mark_price: '0.00',
        open_interest: '0.000000',
        last_trade_price: '1699.84',
        current_funding_rate: '0.0000',
        funding_timestamp: 0
      }
    }
  }

  assert.deepStrictEqual(createMapper('lighter', localTimestamp).map(message, localTimestamp), [])

  // STONK/4095 published a funding rate before its first mark/index prices or funding payment.
  const newMarketTimestamp = new Date('2026-09-15T12:15:36.152Z')
  const newMarket = {
    channel: 'market_stats:all',
    type: 'update/market_stats',
    timestamp: 1789474536147,
    market_stats: {
      '4095': {
        market_id: 4095,
        index_price: '0.18163',
        mark_price: '0.18163',
        open_interest: '0.000000',
        last_trade_price: '0.00000',
        current_funding_rate: '0.0002',
        funding_timestamp: 0
      }
    }
  }

  const initialNewMarket = {
    ...newMarket,
    timestamp: 1789474536047,
    market_stats: {
      '4095': { ...newMarket.market_stats['4095'], mark_price: '0.00000', index_price: '0.00000' }
    }
  }

  const initialMapped = createMapper('lighter', newMarketTimestamp).map(initialNewMarket, newMarketTimestamp)
  assert.equal(initialMapped.length, 1)
  assert.equal(initialMapped[0].fundingRate, 0.000002)
  assert.equal(initialMapped[0].markPrice, undefined)
  assert.equal(initialMapped[0].indexPrice, undefined)

  const mapped = createMapper('lighter', newMarketTimestamp).map(newMarket, newMarketTimestamp)
  assert.equal(mapped.length, 1)
  assert.equal(mapped[0].symbol, '4095')
  assert.equal(mapped[0].markPrice, 0.18163)
  assert.equal(mapped[0].lastPrice, undefined)
})

test('ignore Lighter market stats with funding older than 12 hours', () => {
  const localTimestamp = new Date('2026-09-24T00:00:00.774Z')
  // Recorded initial snapshot; keep only relevant fields and markets. DOLO (75) last funded 10 hours earlier.
  const message = {
    channel: 'market_stats:all',
    market_stats: {
      '1': {
        market_id: 1,
        index_price: '84396.9',
        mark_price: '84370.4',
        open_interest: '182560941.505280',
        last_trade_price: '84375.2',
        current_funding_rate: '0.0012',
        funding_timestamp: 1790208000001
      },
      '22': {
        market_id: 22,
        index_price: '0.05990',
        mark_price: '0.06013',
        open_interest: '0.000000',
        last_trade_price: '0.06013',
        current_funding_rate: '0.0758',
        funding_timestamp: 1762282800001
      },
      '54': {
        market_id: 54,
        index_price: '0.062634',
        mark_price: '0.062636',
        open_interest: '0.000000',
        last_trade_price: '0.062636',
        current_funding_rate: '0.0001',
        funding_timestamp: 1761480000002
      },
      '75': {
        market_id: 75,
        index_price: '0.02940',
        mark_price: '0.02955',
        open_interest: '0.000000',
        last_trade_price: '0.02955',
        current_funding_rate: '0.0188',
        funding_timestamp: 1790172000001
      }
    },
    timestamp: 1790208000761,
    type: 'subscribed/market_stats'
  }

  for (const exchange of ['lighter', 'lighter-rh'] as const) {
    snapshot(createMapper(exchange, localTimestamp).map(message, localTimestamp))

    // Check the 12-hour boundary on per-market updates as well, independently of the replay's wall-clock date.
    for (const [fundingTimestamp, expectedCount] of [
      [message.timestamp - 12 * 60 * 60 * 1000, 1],
      [message.timestamp - 12 * 60 * 60 * 1000 - 1, 0],
      [0, 1]
    ]) {
      const update = {
        ...message,
        type: 'update/market_stats',
        channel: 'market_stats:1',
        market_stats: { ...message.market_stats['1'], funding_timestamp: fundingTimestamp }
      }
      const mapper = createMapper(exchange, localTimestamp)
      assert.equal(mapper.map(update, localTimestamp).length, expectedCount)
    }
  }
})

test('map lighter ticker messages', () => {
  const localTimestamp = new Date('2026-04-20T11:35:00.000Z')

  const messages = [
    // subscribed/ticker — initial BBO snapshot (real captured message)
    {
      type: 'subscribed/ticker',
      channel: 'ticker:1',
      last_updated_at: 1776695866952028,
      nonce: 10385958485,
      ticker: {
        s: 'BTC',
        a: { price: '75531.6', size: '0.53087' },
        b: { price: '75531.5', size: '0.00120' },
        last_updated_at: 1776695866952028
      },
      timestamp: 1776695867145
    },
    // update/ticker — BBO changed (real captured message)
    {
      type: 'update/ticker',
      channel: 'ticker:1',
      last_updated_at: 1776695867144750,
      nonce: 10385958486,
      ticker: {
        s: 'BTC',
        a: { price: '75531.6', size: '0.52927' },
        b: { price: '75524.4', size: '0.10752' },
        last_updated_at: 1776695867144750
      },
      timestamp: 1776695867147
    },
    {
      type: 'update/ticker',
      channel: 'ticker:1',
      last_updated_at: 1776695867144751,
      nonce: 10385958487,
      ticker: {
        s: 'BTC',
        b: {},
        last_updated_at: 1776695867144751
      },
      timestamp: 1776695867148
    },
    {
      type: 'update/ticker',
      channel: 'ticker:1',
      last_updated_at: 1776695867144752,
      nonce: 10385958488,
      timestamp: 1776695867149
    }
  ]

  const mapper = createMapper('lighter', localTimestamp)

  for (const message of messages) {
    const mappedMessages = mapper.map(message, localTimestamp)
    snapshot(mappedMessages)
  }
})

test('map lighter RH trade messages', () => {
  const localTimestamp = new Date('2026-09-14T08:32:00.000Z')

  const messages = [
    // update/trade — real captured RH message
    {
      channel: 'trade:0',
      liquidation_trades: [],
      nonce: 1777827447,
      trades: [
        {
          trade_id: 661593832,
          trade_id_str: '661593832',
          tx_hash: '08573b0bdb7adecdddd080a173b994dc7275b7ec0bd4c33931e472cdd7cae5debf8eb4c7ec8be860',
          type: 'trade',
          market_id: 0,
          size: '0.0523',
          price: '2521.18',
          usd_amount: '131.857714',
          ask_id: 281475049306654,
          ask_id_str: '281475049306654',
          bid_id: 562949877266857,
          bid_id_str: '562949877266857',
          ask_client_id: 105349662651628,
          ask_client_id_str: '105349662651628',
          bid_client_id: 560867,
          bid_client_id_str: '560867',
          ask_account_id: 23521,
          bid_account_id: 4838,
          is_maker_ask: false,
          block_height: 21843648,
          timestamp: 1789374722541,
          taker_position_size_before: '0.0000',
          taker_entry_quote_before: '0.000000',
          taker_initial_margin_fraction_before: 5000,
          taker_position_sign_changed: true,
          maker_fee: 102,
          maker_position_size_before: '-2.3285',
          maker_entry_quote_before: '5876.196844',
          maker_initial_margin_fraction_before: 200,
          transaction_time: 1789374722613391,
          maker_allocated_margin_usdc_before: 118083597,
          maker_allocated_margin_usdc_after: 115431344,
          ask_order_version: 0,
          bid_order_version: 0
        }
      ],
      type: 'update/trade'
    },
    // Recorded, newest trade first
    {
      channel: 'trade:1',
      liquidation_trades: [],
      nonce: 6563439397,
      trades: [
        {
          trade_id: 4266610734,
          trade_id_str: '4266610734',
          tx_hash: '000000035bcc9623000001a231f8f85d000000000000000000000000000000000000000000000000',
          type: 'trade',
          market_id: 1,
          market_symbol: 'BTC',
          market_kind: 'perps',
          size: '0.06490',
          price: '60434.1',
          usd_amount: '3922.173090',
          ask_id: 562950247654250,
          ask_id_str: '562950247654250',
          bid_id: 844424636742949,
          bid_id_str: '844424636742949',
          ask_client_id: 2140154876310,
          ask_client_id_str: '2140154876310',
          bid_client_id: 9360995903786,
          bid_client_id_str: '9360995903786',
          ask_account_id: 39873,
          bid_account_id: 39,
          is_maker_ask: false,
          block_height: 81273967,
          timestamp: 1796134729821,
          taker_position_size_before: '0.07932',
          taker_entry_quote_before: '4796.717834',
          taker_initial_margin_fraction_before: 500,
          maker_fee: 84,
          maker_position_size_before: '0.06137',
          maker_entry_quote_before: '3709.389025',
          maker_initial_margin_fraction_before: 200,
          transaction_time: 1796134729902995,
          ask_order_version: 0,
          bid_order_version: 0
        },
        {
          trade_id: 4266610733,
          trade_id_str: '4266610733',
          tx_hash: 'b88a730c056e1bcf98772b9057d27cc42d85db37295343c96ee664b327475058929b3ae596ca2405',
          type: 'trade',
          market_id: 1,
          market_symbol: 'BTC',
          market_kind: 'perps',
          size: '0.00020',
          price: '60440.0',
          usd_amount: '12.088000',
          ask_id: 562950247654250,
          ask_id_str: '562950247654250',
          bid_id: 844424636745374,
          bid_id_str: '844424636745374',
          ask_client_id: 2140154876310,
          ask_client_id_str: '2140154876310',
          bid_client_id: 1796117881811,
          bid_client_id_str: '1796117881811',
          ask_account_id: 39873,
          bid_account_id: 22269,
          is_maker_ask: false,
          block_height: 81273967,
          timestamp: 1796134729821,
          taker_position_size_before: '0.07952',
          taker_entry_quote_before: '4808.812433',
          taker_initial_margin_fraction_before: 500,
          maker_position_size_before: '0.00220',
          maker_entry_quote_before: '133.079365',
          maker_initial_margin_fraction_before: 1000,
          transaction_time: 1796134729902930,
          ask_order_version: 0,
          bid_order_version: 0
        }
      ],
      type: 'update/trade'
    }
  ]

  const mapper = createMapper('lighter-rh', localTimestamp)

  for (const message of messages) {
    snapshot(mapper.map(message, localTimestamp))
  }
})

test('map lighter RH order book messages', () => {
  const localTimestamp = new Date('2026-09-14T08:32:00.000Z')

  const messages = [
    // subscribed/order_book — real captured RH snapshot
    {
      channel: 'order_book:0',
      last_updated_at: 1789374721048002,
      offset: 11835516,
      order_book: {
        code: 0,
        asks: [{ price: '2521.52', size: '0.2321' }],
        bids: [{ price: '2521.18', size: '0.3966' }],
        offset: 11835516,
        nonce: 1777826317,
        last_updated_at: 1789374721048002,
        begin_nonce: 0
      },
      timestamp: 1789374721136,
      type: 'subscribed/order_book'
    }
  ]

  const mapper = createMapper('lighter-rh', localTimestamp)

  for (const message of messages) {
    snapshot(mapper.map(message, localTimestamp))
  }
})

test('map lighter RH market stats messages', () => {
  const localTimestamp = new Date('2026-09-14T08:32:00.000Z')

  const messages = [
    // update/market_stats — real captured RH message
    {
      channel: 'market_stats:0',
      market_stats: {
        symbol: 'ETH',
        market_id: 0,
        index_price: '2521.98',
        mark_price: '2521.42',
        mid_price: '2521.35',
        best_ask_price: '2521.52',
        best_bid_price: '2521.18',
        open_interest: '20701782.300430',
        open_interest_limit: '72057594037927936.000000',
        funding_clamp_small: '0.0500',
        funding_clamp_big: '4.0000',
        last_trade_price: '2521.18',
        current_funding_rate: '0.0012',
        funding_rate: '0.0012',
        funding_timestamp: 1789372800000,
        daily_base_token_volume: 25607.4639,
        daily_quote_token_volume: 63982448.703414,
        daily_price_low: 2461.78,
        daily_price_high: 2532.01,
        daily_price_change: 1.5223194334282182,
        base_interest_rate: '0.0100',
        premium: '-0.0104'
      },
      timestamp: 1789374722769,
      type: 'update/market_stats'
    }
  ]

  const mapper = createMapper('lighter-rh', localTimestamp)

  for (const message of messages) {
    snapshot(mapper.map(message, localTimestamp))
  }
})

test('map lighter RH initial BBO for a quiet market', () => {
  const localTimestamp = new Date('2026-09-23T00:00:00.809Z')
  const mapper = createMapper('lighter-rh', localTimestamp)
  snapshot(
    mapper.map(
      {
        channel: 'ticker:2048',
        last_updated_at: 1790083245368184,
        nonce: 2258095431,
        ticker: { s: 'ETH/USDG', a: { price: '', size: '' }, b: { price: '1.05', size: '228.7524' }, last_updated_at: 1790083245368184 },
        timestamp: 1790121600248,
        type: 'subscribed/ticker'
      },
      localTimestamp
    )
  )
})

test('map lighter RH ticker messages', () => {
  const localTimestamp = new Date('2026-09-14T08:32:00.000Z')

  const messages = [
    // update/ticker — real captured RH message
    {
      channel: 'ticker:0',
      last_updated_at: 1789374721651704,
      nonce: 1777826727,
      ticker: {
        s: 'ETH',
        a: { price: '2521.52', size: '0.2321' },
        b: { price: '2521.19', size: '1.3554' },
        last_updated_at: 1789374721651704
      },
      timestamp: 1789374721652,
      type: 'update/ticker'
    }
  ]

  const mapper = createMapper('lighter-rh', localTimestamp)

  for (const message of messages) {
    snapshot(mapper.map(message, localTimestamp))
  }
})

test('map mexc messages', () => {
  const localTimestamp = new Date('2026-05-27T00:00:00.000Z')
  const mapper = createMapper('mexc', localTimestamp)

  assert.deepStrictEqual(
    mapper.map(
      {
        id: 0,
        code: 0,
        msg: 'spot@public.aggre.deals.v3.api.pb@10ms@BTCUSDT'
      },
      localTimestamp
    ),
    []
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.deals.v3.api.pb@10ms@XENUSDT',
        symbol: 'XENUSDT',
        sendTime: '1781337091703'
      },
      localTimestamp
    ),
    []
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.depth.v3.api.pb@10ms@XENUSDT',
        symbol: 'XENUSDT',
        sendTime: '1781337091703'
      },
      localTimestamp
    ),
    []
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.deals.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1710000000000',
        publicAggreDeals: {
          deals: [
            {
              price: '100.1',
              quantity: '0.2',
              tradeType: 1,
              time: '1710000000001',
              tradeId: '698165549569396736X0_698165549569396737X0'
            },
            {
              price: '100.2',
              quantity: '0.3',
              tradeType: 2,
              time: '1710000000002',
              tradeId: '698165549569396738X0_698165549569396739X0'
            }
          ],
          eventType: 'spot@public.aggre.deals.v3.api.pb@10ms'
        }
      },
      localTimestamp
    ),
    [
      {
        type: 'trade',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        id: '698165549569396736X0_698165549569396737X0',
        price: 100.1,
        amount: 0.2,
        side: 'buy',
        timestamp: new Date('2024-03-09T16:00:00.001Z'),
        localTimestamp
      },
      {
        type: 'trade',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        id: '698165549569396738X0_698165549569396739X0',
        price: 100.2,
        amount: 0.3,
        side: 'sell',
        timestamp: new Date('2024-03-09T16:00:00.002Z'),
        localTimestamp
      }
    ]
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.depth.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1710000000000',
        publicAggreDepths: {
          asks: [],
          bids: [{ price: '99.9', quantity: '0.5' }],
          eventType: 'spot@public.aggre.depth.v3.api.pb@10ms',
          fromVersion: '101',
          toVersion: '101'
        }
      },
      localTimestamp
    ),
    []
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.depth.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1710000000001',
        publicAggreDepths: {
          asks: [{ price: '100.1', quantity: '0' }],
          bids: [{ price: '99.7', quantity: '1.1' }],
          eventType: 'spot@public.aggre.depth.v3.api.pb@10ms',
          fromVersion: '102',
          toVersion: '102'
        }
      },
      localTimestamp
    ),
    []
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.depth.snapshot.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        generated: true,
        publicAggreDepthsSnapshot: {
          asks: [['100.1', '1.2']],
          bids: [['99.8', '2.3']],
          lastUpdateId: 100,
          timestamp: 1710000000002
        }
      },
      localTimestamp
    ),
    [
      {
        type: 'book_change',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        isSnapshot: true,
        bids: [
          { price: 99.8, amount: 2.3 },
          { price: 99.9, amount: 0.5 },
          { price: 99.7, amount: 1.1 }
        ],
        asks: [],
        timestamp: new Date('2024-03-09T16:00:00.002Z'),
        localTimestamp
      }
    ]
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.bookTicker.v3.api.pb@10ms@XENUSDT',
        symbol: 'XENUSDT',
        sendTime: '1781337091703'
      },
      localTimestamp
    ),
    []
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.depth.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1710000000003',
        publicAggreDepths: {
          asks: [{ price: '100.1', quantity: '0' }],
          bids: [{ price: '99.7', quantity: '1.1' }],
          eventType: 'spot@public.aggre.depth.v3.api.pb@10ms',
          fromVersion: '103',
          toVersion: '103'
        }
      },
      localTimestamp
    ),
    [
      {
        type: 'book_change',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        isSnapshot: false,
        bids: [{ price: 99.7, amount: 1.1 }],
        asks: [{ price: 100.1, amount: 0 }],
        timestamp: new Date('2024-03-09T16:00:00.003Z'),
        localTimestamp
      }
    ]
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.depth.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1710000000005',
        publicAggreDepths: {
          asks: [{ price: '100.3', quantity: '0.4' }],
          eventType: 'spot@public.aggre.depth.v3.api.pb@10ms',
          fromVersion: '104',
          toVersion: '104'
        }
      },
      localTimestamp
    ),
    [
      {
        type: 'book_change',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        isSnapshot: false,
        bids: [],
        asks: [{ price: 100.3, amount: 0.4 }],
        timestamp: new Date('2024-03-09T16:00:00.005Z'),
        localTimestamp
      }
    ]
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.depth.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1710000000006',
        publicAggreDepths: {
          bids: [{ price: '99.6', quantity: '0.8' }],
          eventType: 'spot@public.aggre.depth.v3.api.pb@10ms',
          fromVersion: '105',
          toVersion: '105'
        }
      },
      localTimestamp
    ),
    [
      {
        type: 'book_change',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        isSnapshot: false,
        bids: [{ price: 99.6, amount: 0.8 }],
        asks: [],
        timestamp: new Date('2024-03-09T16:00:00.006Z'),
        localTimestamp
      }
    ]
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.bookTicker.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1710000000004',
        publicAggreBookTicker: {
          bidPrice: '99.9',
          bidQuantity: '1.2',
          askPrice: '100.1',
          askQuantity: '2.3'
        }
      },
      localTimestamp
    ),
    [
      {
        type: 'book_ticker',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        askAmount: 2.3,
        askPrice: 100.1,
        bidPrice: 99.9,
        bidAmount: 1.2,
        timestamp: new Date('2024-03-09T16:00:00.004Z'),
        localTimestamp
      }
    ]
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.bookTicker.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1710000000005',
        publicAggreBookTicker: {
          bidPrice: '100',
          bidQuantity: '4',
          askPrice: '',
          askQuantity: ''
        }
      },
      localTimestamp
    ),
    [
      {
        type: 'book_ticker',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        askAmount: undefined,
        askPrice: undefined,
        bidPrice: 100,
        bidAmount: 4,
        timestamp: new Date('2024-03-09T16:00:00.005Z'),
        localTimestamp
      }
    ]
  )
})

test('map mexc buffered depth updates with omitted side', () => {
  const localTimestamp = new Date('2026-06-18T00:00:00.000Z')
  const mapper = createMapper('mexc', localTimestamp)

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.depth.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1781740800130',
        publicAggreDepths: {
          asks: [
            { price: '64526.18', quantity: '0.32477055' },
            { price: '64849.35', quantity: '0.01209236' }
          ],
          eventType: 'spot@public.aggre.depth.v3.api.pb@10ms',
          fromVersion: '74483042021',
          toVersion: '74483042022'
        }
      },
      localTimestamp
    ),
    []
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.depth.snapshot.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        generated: true,
        publicAggreDepthsSnapshot: {
          asks: [['64530.00', '1']],
          bids: [['64520.00', '1']],
          lastUpdateId: 74483042020,
          timestamp: 1781740800000
        }
      },
      localTimestamp
    ),
    [
      {
        type: 'book_change',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        isSnapshot: true,
        bids: [{ price: 64520, amount: 1 }],
        asks: [
          { price: 64530, amount: 1 },
          { price: 64526.18, amount: 0.32477055 },
          { price: 64849.35, amount: 0.01209236 }
        ],
        timestamp: new Date('2026-06-18T00:00:00.000Z'),
        localTimestamp
      }
    ]
  )
})

test('map mexc historical buffered depth updates without enforcing full sequence', () => {
  const localTimestamp = new Date('2026-06-18T00:00:00.000Z')
  const mapper = createMapper('mexc', localTimestamp)

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.depth.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1781740800001',
        publicAggreDepths: {
          bids: [{ price: '99', quantity: '1' }],
          eventType: 'spot@public.aggre.depth.v3.api.pb@10ms',
          fromVersion: '101',
          toVersion: '101'
        }
      },
      localTimestamp
    ),
    []
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.depth.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1781740800002',
        publicAggreDepths: {
          asks: [{ price: '101', quantity: '1' }],
          eventType: 'spot@public.aggre.depth.v3.api.pb@10ms',
          fromVersion: '103',
          toVersion: '103'
        }
      },
      localTimestamp
    ),
    []
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.depth.snapshot.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        generated: true,
        publicAggreDepthsSnapshot: {
          asks: [],
          bids: [],
          lastUpdateId: 100,
          timestamp: 1781740800003
        }
      },
      localTimestamp
    ),
    [
      {
        type: 'book_change',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        isSnapshot: true,
        bids: [{ price: 99, amount: 1 }],
        asks: [{ price: 101, amount: 1 }],
        timestamp: new Date('2026-06-18T00:00:00.003Z'),
        localTimestamp
      }
    ]
  )
})

test('map mexc realtime depth update throws when first update has no snapshot overlap', () => {
  const localTimestamp = new Date()
  const mapper = createMapper('mexc', localTimestamp)

  mapper.map(
    {
      channel: 'spot@public.aggre.depth.snapshot.v3.api.pb@10ms@BTCUSDT',
      symbol: 'BTCUSDT',
      generated: true,
      publicAggreDepthsSnapshot: {
        asks: [],
        bids: [],
        lastUpdateId: 100,
        timestamp: Date.now()
      }
    },
    localTimestamp
  )

  assert.throws(
    () =>
      mapper.map(
        {
          channel: 'spot@public.aggre.depth.v3.api.pb@10ms@BTCUSDT',
          symbol: 'BTCUSDT',
          sendTime: Date.now().toString(),
          publicAggreDepths: {
            asks: [{ price: '101', quantity: '1' }],
            eventType: 'spot@public.aggre.depth.v3.api.pb@10ms',
            fromVersion: '102',
            toVersion: '102'
          }
        },
        localTimestamp
      ),
    errorMessageIncludes('MEXC depth snapshot has no overlap with first update')
  )
})

test('map mexc live captured messages', () => {
  const localTimestamp = new Date('2026-06-23T09:46:45.000Z')
  const mapper = createMapper('mexc', localTimestamp)

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.depth.snapshot.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        generated: true,
        publicAggreDepthsSnapshot: {
          asks: [],
          bids: [],
          lastUpdateId: 74891313262,
          timestamp: 1782208005000
        }
      },
      localTimestamp
    ),
    [
      {
        type: 'book_change',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        isSnapshot: true,
        bids: [],
        asks: [],
        timestamp: new Date('2026-06-23T09:46:45.000Z'),
        localTimestamp
      }
    ]
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.depth.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1782208005090',
        publicAggreDepths: {
          asks: [],
          bids: [{ price: '61759.73', quantity: '0.0001778' }],
          eventType: 'spot@public.aggre.depth.v3.api.pb@10ms',
          fromVersion: '74891313263',
          toVersion: '74891313263'
        }
      },
      localTimestamp
    ),
    [
      {
        type: 'book_change',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        isSnapshot: false,
        bids: [{ price: 61759.73, amount: 0.0001778 }],
        asks: [],
        timestamp: new Date('2026-06-23T09:46:45.090Z'),
        localTimestamp
      }
    ]
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.bookTicker.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1782208005090',
        publicAggreBookTicker: {
          bidPrice: '62383.56',
          bidQuantity: '0.07956651',
          askPrice: '62383.57',
          askQuantity: '0.09556'
        }
      },
      localTimestamp
    ),
    [
      {
        type: 'book_ticker',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        askAmount: 0.09556,
        askPrice: 62383.57,
        bidPrice: 62383.56,
        bidAmount: 0.07956651,
        timestamp: new Date('2026-06-23T09:46:45.090Z'),
        localTimestamp
      }
    ]
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'spot@public.aggre.deals.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1782208006171',
        publicAggreDeals: {
          deals: [
            { price: '62383.56', quantity: '0.00008235', tradeType: 2, time: '1782208006167' },
            { price: '62383.57', quantity: '0.00019595', tradeType: 1, time: '1782208006167' },
            { price: '62383.57', quantity: '0.00059353', tradeType: 1, time: '1782208006167' },
            { price: '62383.56', quantity: '0.00027168', tradeType: 2, time: '1782208006168' },
            { price: '62383.57', quantity: '0.00002555', tradeType: 2, time: '1782208006168' }
          ],
          eventType: 'spot@public.aggre.deals.v3.api.pb@10ms'
        }
      },
      localTimestamp
    ),
    [
      {
        type: 'trade',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        id: undefined,
        price: 62383.56,
        amount: 0.00008235,
        side: 'sell',
        timestamp: new Date('2026-06-23T09:46:46.167Z'),
        localTimestamp
      },
      {
        type: 'trade',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        id: undefined,
        price: 62383.57,
        amount: 0.00019595,
        side: 'buy',
        timestamp: new Date('2026-06-23T09:46:46.167Z'),
        localTimestamp
      },
      {
        type: 'trade',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        id: undefined,
        price: 62383.57,
        amount: 0.00059353,
        side: 'buy',
        timestamp: new Date('2026-06-23T09:46:46.167Z'),
        localTimestamp
      },
      {
        type: 'trade',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        id: undefined,
        price: 62383.56,
        amount: 0.00027168,
        side: 'sell',
        timestamp: new Date('2026-06-23T09:46:46.168Z'),
        localTimestamp
      },
      {
        type: 'trade',
        symbol: 'BTCUSDT',
        exchange: 'mexc',
        id: undefined,
        price: 62383.57,
        amount: 0.00002555,
        side: 'sell',
        timestamp: new Date('2026-06-23T09:46:46.168Z'),
        localTimestamp
      }
    ]
  )
})

test('map mexc futures messages', () => {
  const localTimestamp = new Date('2026-05-27T12:00:00.000Z')
  const mapper = createMapper('mexc-futures', localTimestamp)

  assert.deepStrictEqual(
    mapper.map(
      {
        symbol: 'BTC_USDT',
        data: [
          {
            p: 115309.8,
            v: 55,
            T: 2,
            O: 3,
            M: 1,
            t: 1755487578276,
            i: '13064218826',
            cts: '1755487578276'
          },
          {
            p: 115309.8,
            v: 11,
            T: 1,
            O: 3,
            M: 1,
            t: 1755487578275,
            i: '13064218827',
            cts: '1755487578275'
          }
        ],
        channel: 'push.deal',
        ts: 1755487578276
      },
      localTimestamp
    ),
    [
      {
        type: 'trade',
        symbol: 'BTC_USDT',
        exchange: 'mexc-futures',
        id: '13064218826',
        price: 115309.8,
        amount: 55,
        side: 'sell',
        timestamp: new Date('2025-08-18T03:26:18.276Z'),
        localTimestamp
      },
      {
        type: 'trade',
        symbol: 'BTC_USDT',
        exchange: 'mexc-futures',
        id: '13064218827',
        price: 115309.8,
        amount: 11,
        side: 'buy',
        timestamp: new Date('2025-08-18T03:26:18.275Z'),
        localTimestamp
      }
    ]
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'push.depth',
        data: {
          asks: [[6859.5, 3251, 1]],
          bids: [[6858.5, 42, 7]],
          cts: 1587442021983,
          version: 96801927
        },
        symbol: 'BTC_USDT',
        ts: 1587442022003
      },
      localTimestamp
    ),
    []
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'push.depth.snapshot',
        generated: true,
        data: {
          cts: null,
          asks: [[6860.5, 2, 3]],
          bids: [[6857.5, 4, 5]],
          timestamp: 1587442021003,
          version: 96801926
        },
        symbol: 'BTC_USDT'
      },
      localTimestamp
    ),
    [
      {
        type: 'book_change',
        symbol: 'BTC_USDT',
        exchange: 'mexc-futures',
        isSnapshot: true,
        bids: [
          { price: 6857.5, amount: 4 },
          { price: 6858.5, amount: 42 }
        ],
        asks: [
          { price: 6860.5, amount: 2 },
          { price: 6859.5, amount: 3251 }
        ],
        timestamp: new Date('2020-04-21T04:07:01.003Z'),
        localTimestamp
      }
    ]
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'push.depth',
        data: {
          asks: [],
          bids: [[6858.5, 7, 9]],
          version: 96801930
        },
        symbol: 'BTC_USDT',
        ts: 1587442023003
      },
      localTimestamp
    ),
    [
      {
        type: 'book_change',
        symbol: 'BTC_USDT',
        exchange: 'mexc-futures',
        isSnapshot: false,
        bids: [{ price: 6858.5, amount: 7 }],
        asks: [],
        timestamp: new Date('2020-04-21T04:07:03.003Z'),
        localTimestamp
      }
    ]
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'push.depth',
        data: {
          asks: [[6860.5, 0, 0]],
          bids: [[6858.5, 6, 8]],
          begin: 96801931,
          end: 96801931,
          version: 96801931
        },
        symbol: 'BTC_USDT',
        ts: 1587442022003
      },
      localTimestamp
    ),
    [
      {
        type: 'book_change',
        symbol: 'BTC_USDT',
        exchange: 'mexc-futures',
        isSnapshot: false,
        bids: [{ price: 6858.5, amount: 6 }],
        asks: [{ price: 6860.5, amount: 0 }],
        timestamp: new Date('2020-04-21T04:07:02.003Z'),
        localTimestamp
      }
    ]
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'push.index.price',
        data: {
          price: 6861.7,
          symbol: 'BTC_USDT'
        },
        symbol: 'BTC_USDT',
        ts: 1587442021003
      },
      localTimestamp
    ),
    []
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'push.fair.price',
        data: {
          price: 6867.5,
          symbol: 'BTC_USDT'
        },
        symbol: 'BTC_USDT',
        ts: 1587442021503
      },
      localTimestamp
    ),
    []
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'push.ticker',
        data: {
          ask1: 6866.5,
          bid1: 6865,
          fairPrice: 6867.4,
          fundingRate: 0.0008,
          high24Price: 7223.5,
          indexPrice: 6861.6,
          lastPrice: 6865.5,
          lower24Price: 6756,
          maxBidPrice: 7073.42,
          minAskPrice: 6661.37,
          riseFallRate: -0.0424,
          riseFallValue: -304.5,
          symbol: 'BTC_USDT',
          timestamp: 1587442022003,
          holdVol: 2284742,
          volume24: 164586129,
          riseFallRates: [-0.0424, -0.0419, -0.0407],
          riseFallRatesOfTimezone: [-0.0402, -0.0398, -0.0388],
          zone: 'UTC+8'
        },
        symbol: 'BTC_USDT'
      },
      localTimestamp
    ),
    [
      {
        type: 'derivative_ticker',
        symbol: 'BTC_USDT',
        exchange: 'mexc-futures',
        lastPrice: 6865.5,
        openInterest: 2284742,
        fundingRate: undefined,
        fundingTimestamp: undefined,
        predictedFundingRate: undefined,
        indexPrice: 6861.6,
        markPrice: 6867.4,
        timestamp: new Date('2020-04-21T04:07:02.003Z'),
        localTimestamp
      }
    ]
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'push.funding.rate',
        data: {
          rate: 0.0012,
          symbol: 'BTC_USDT',
          nextSettleTime: 1587445200000
        },
        symbol: 'BTC_USDT',
        ts: 1587442022503
      },
      localTimestamp
    ),
    []
  )

  assert.deepStrictEqual(
    mapper.map(
      {
        channel: 'push.ticker',
        data: {
          ask1: 6866.6,
          bid1: 6865.1,
          contractId: 10,
          fairPrice: 6867.5,
          fundingRate: 0.0008,
          high24Price: 7223.5,
          indexPrice: 6861.7,
          lastPrice: 6865.6,
          lower24Price: 6756,
          maxBidPrice: 7073.42,
          minAskPrice: 6661.37,
          riseFallRate: -0.0424,
          riseFallValue: -304.5,
          symbol: 'BTC_USDT',
          timestamp: 1587442023003,
          holdVol: 2284743,
          volume24: 164586129
        },
        symbol: 'BTC_USDT'
      },
      localTimestamp
    ),
    [
      {
        type: 'derivative_ticker',
        symbol: 'BTC_USDT',
        exchange: 'mexc-futures',
        lastPrice: 6865.6,
        openInterest: 2284743,
        fundingRate: 0.0012,
        fundingTimestamp: new Date('2020-04-21T05:00:00.000Z'),
        predictedFundingRate: undefined,
        indexPrice: 6861.7,
        markPrice: 6867.5,
        timestamp: new Date('2020-04-21T04:07:03.003Z'),
        localTimestamp
      }
    ]
  )
})

test('map mexc futures ignores empty tickers before the market opens', () => {
  const localTimestamp = new Date('2026-09-29T05:28:48.2666934Z')
  const mapper = createMapper('mexc-futures', localTimestamp)

  // Recorded before listing: no last price, open interest, mark price or index price.
  assert.deepStrictEqual(
    mapper.map(
      {
        symbol: 'NANYAPLSTSTOCK_USDT',
        data: {
          symbol: 'NANYAPLSTSTOCK_USDT',
          lastPrice: 0,
          riseFallRate: 0,
          volume24: 0,
          amount24: 0,
          lower24Price: 0,
          high24Price: 0,
          timestamp: 1790659727121,
          holdVol: 0,
          riseFallValue: 0,
          zone: 'UTC+8',
          riseFallRates: [null, null, null, null, null, null],
          riseFallRatesOfTimezone: [0, 0, 0]
        },
        channel: 'push.ticker',
        ts: 1790659727121
      },
      localTimestamp
    ),
    []
  )
})

test('map mexc futures preserves an open interest update to zero', () => {
  const localTimestamp = new Date('2026-09-29T05:28:00.000Z')
  const mapper = createMapper('mexc-futures', localTimestamp)
  const message = {
    symbol: 'BTC_USDT',
    channel: 'push.ticker',
    data: {
      lastPrice: 83232.2,
      fairPrice: 83234.7,
      indexPrice: 83279.1,
      holdVol: 516611497,
      timestamp: 1790659678740
    }
  }

  const [initial] = mapper.map(message, localTimestamp)
  const [updated] = mapper.map({ ...message, data: { ...message.data, holdVol: 0 } }, localTimestamp)

  assert.deepStrictEqual(updated, { ...initial, openInterest: 0 })
})

test('map mexc futures realtime depth update throws when first update has no snapshot overlap', () => {
  const localTimestamp = new Date()
  const mapper = createMapper('mexc-futures')

  mapper.map(
    {
      channel: 'push.depth.snapshot',
      generated: true,
      data: {
        cts: null,
        asks: [],
        bids: [],
        timestamp: Date.now(),
        version: 100
      },
      symbol: 'BTC_USDT'
    },
    localTimestamp
  )

  assert.throws(
    () =>
      mapper.map(
        {
          channel: 'push.depth',
          depthMerge: {
            asks: [{ price: '101', vol: '1', count: 1 }],
            beginVersion: '102',
            endVersion: '102'
          },
          symbol: 'BTC_USDT',
          ts: Date.now()
        },
        localTimestamp
      ),
    errorMessageIncludes('MEXC futures depth snapshot has no overlap with first update')
  )
})

test('map bitvavo messages', () => {
  const localTimestamp = new Date('2026-09-16T07:36:12.000Z')
  const mapper = createMapper('bitvavo', localTimestamp)
  const messages = [
    {
      event: 'subscribed',
      subscriptions: { book: ['BTC-EUR'], trades: ['BTC-EUR'], ticker: ['BTC-EUR'] }
    },
    {
      event: 'trade',
      id: '00000000-0000-057b-0000-0000002c34ff',
      amount: '1',
      price: '187.19',
      timestamp: 1789544142667,
      market: 'TAO-EUR',
      side: 'buy',
      timestampNs: '1789544142667191452'
    },
    {
      event: 'book',
      market: 'BTC-EUR',
      nonce: 101,
      bids: [['9999', '2']],
      asks: [],
      timestamp: '1789544170613624376',
      startMdSeqNo: 101,
      endMdSeqNo: 101,
      type: 'update'
    },
    {
      action: 'getBook',
      requestId: 5,
      response: {
        market: 'BTC-EUR',
        nonce: 100,
        bids: [['9998', '1']],
        asks: [['10001', '3']],
        timestamp: '1789543911187257474',
        mdSeqNo: 100
      }
    },
    {
      event: 'book',
      market: 'BTC-EUR',
      nonce: 102,
      bids: [],
      asks: [['10001', '0']],
      timestamp: '1789544171613624376',
      startMdSeqNo: 102,
      endMdSeqNo: 102,
      type: 'update'
    },
    {
      event: 'ticker',
      market: 'BLEND-EUR',
      bestBid: '0.05234',
      bestBidSize: '200',
      bestAsk: '0.05248',
      bestAskSize: '100'
    },
    {
      event: 'ticker',
      market: 'EUL-EUR',
      bestAsk: '1.097',
      bestAskSize: '10'
    },
    {
      event: 'ticker',
      market: 'MLN-EUR',
      bestBid: '1.146',
      bestBidSize: '5'
    },
    {
      event: 'ticker',
      market: 'EMPTY-EUR',
      bestBid: '0',
      bestBidSize: '0',
      bestAsk: '0',
      bestAskSize: '0'
    },
    {
      event: 'ticker',
      market: 'LSK-EUR',
      lastPrice: '0.42'
    }
  ]

  for (const message of messages) {
    snapshot(mapper.map(message, localTimestamp))
  }
})

test('preserves unchanged Bitvavo ticker fields and handles explicit removals', () => {
  const localTimestamp = new Date('2026-09-16T07:36:12.000Z')
  const mapper = createMapper('bitvavo', localTimestamp)

  mapper.map(
    {
      event: 'ticker',
      market: 'ETH-EUR',
      bestBid: '100',
      bestBidSize: '2',
      bestAsk: '101',
      bestAskSize: '3'
    },
    localTimestamp
  )

  assert.deepStrictEqual(mapper.map({ event: 'ticker', market: 'ETH-EUR', bestBid: '99', bestBidSize: '4' }, localTimestamp), [
    {
      type: 'book_ticker',
      symbol: 'ETH-EUR',
      exchange: 'bitvavo',
      askAmount: 3,
      askPrice: 101,
      bidAmount: 4,
      bidPrice: 99,
      timestamp: localTimestamp,
      localTimestamp
    }
  ])

  assert.deepStrictEqual(mapper.map({ event: 'ticker', market: 'ETH-EUR', bestAsk: '102', bestAskSize: '5' }, localTimestamp), [
    {
      type: 'book_ticker',
      symbol: 'ETH-EUR',
      exchange: 'bitvavo',
      askAmount: 5,
      askPrice: 102,
      bidAmount: 4,
      bidPrice: 99,
      timestamp: localTimestamp,
      localTimestamp
    }
  ])

  assert.deepStrictEqual(mapper.map({ event: 'ticker', market: 'ETH-EUR', bestBid: '0', bestBidSize: '0' }, localTimestamp), [
    {
      type: 'book_ticker',
      symbol: 'ETH-EUR',
      exchange: 'bitvavo',
      askAmount: 5,
      askPrice: 102,
      bidAmount: undefined,
      bidPrice: undefined,
      timestamp: localTimestamp,
      localTimestamp
    }
  ])
})

test('Bitvavo checks live snapshot overlap and skips obsolete updates during replay', () => {
  for (const live of [false, true]) {
    const localTimestamp = live ? new Date() : new Date('2026-09-23T00:00:00Z')
    const mapper = normalizeBookChanges('bitvavo', localTimestamp)
    const snapshot = {
      action: 'getBook',
      requestId: 1,
      response: { market: 'BTC-EUR', nonce: 100, mdSeqNo: 100, timestamp: '1790121600307696747', bids: [], asks: [] }
    }
    const update = {
      event: 'book',
      market: 'BTC-EUR',
      nonce: 102,
      startMdSeqNo: 102,
      endMdSeqNo: 102,
      timestamp: '1790121600459180262',
      bids: [['75278', '1']],
      asks: []
    }
    assert.strictEqual([...mapper.map(snapshot, localTimestamp)!][0].isSnapshot, true)
    assert.deepStrictEqual([...mapper.map({ ...update, nonce: 100, startMdSeqNo: 100, endMdSeqNo: 100 }, localTimestamp)!], [])
    if (live) {
      assert.throws(() => [...mapper.map(update, localTimestamp)!], /snapshot has no overlap/)
    } else {
      assert.deepStrictEqual([...mapper.map(update, localTimestamp)!][0].bids, [{ price: 75278, amount: 1 }])
    }
  }
})

test('map polymarket messages', () => {
  const localTimestamp = new Date('2026-05-11T06:30:00.000Z')

  const messages = [
    // book snapshot single object
    {
      event_type: 'book',
      asset_id: '50004092451487013519117521377876897159157506656261391593572775546589316505011',
      market: '0x7d325e7050162fe19c7d4dba4583cae55d1661f8b71ff6945916b8ba284eaa51',
      timestamp: '1778480069765',
      hash: '45f2026aa4eb8dee21005241e2fb95c3a5cc3a78',
      bids: [
        { price: '0.01', size: '505' },
        { price: '0.59', size: '15.25' }
      ],
      asks: [{ price: '0.99', size: '2501' }],
      tick_size: '0.01',
      last_trade_price: ''
    },
    // book snapshot array (multiple assets in one message)
    [
      {
        event_type: 'book',
        asset_id: '50004092451487013519117521377876897159157506656261391593572775546589316505011',
        market: '0x7d325e7050162fe19c7d4dba4583cae55d1661f8b71ff6945916b8ba284eaa51',
        timestamp: '1778480069765',
        hash: '45f2026aa4eb8dee21005241e2fb95c3a5cc3a78',
        bids: [{ price: '0.60', size: '100' }],
        asks: [{ price: '0.98', size: '200' }],
        tick_size: '0.01',
        last_trade_price: ''
      },
      {
        event_type: 'book',
        asset_id: '114598918128008649573289110164634285301775348261383142320713626791317488686608',
        market: '0x7d325e7050162fe19c7d4dba4583cae55d1661f8b71ff6945916b8ba284eaa51',
        timestamp: '1778464937192',
        hash: '8b2d393ef49638c22a522aa5602df5d6de7185ab',
        bids: [{ price: '0.45', size: '50' }],
        asks: [{ price: '0.94', size: '11.53' }],
        tick_size: '0.01',
        last_trade_price: ''
      }
    ],
    // price_change with two different asset_ids (one bid, one ask)
    {
      market: '0xa8adfd2128c320af6b3369aae60e69a88e06dd0baf98122cae11ac15bebcaff6',
      price_changes: [
        {
          asset_id: '32029059041121237772501910512051792285371148723936508019755582547379001566932',
          price: '0.05',
          size: '2849.22',
          side: 'BUY',
          hash: '2a784b3f6149b2430b8c21cf0f3302c9d6e5a8e3',
          best_bid: '0.99',
          best_ask: '1'
        },
        {
          asset_id: '44076628926488158747612441576415392346365146558144994485384867009865003867169',
          price: '0.95',
          size: '2849.22',
          side: 'SELL',
          hash: '2e83aa931bc04b2ce1b80e3ae79d05282e89f26b',
          best_bid: '0',
          best_ask: '0.01'
        }
      ],
      timestamp: '1778480999942',
      event_type: 'price_change'
    },
    // price_change with size 0 (level removal)
    {
      market: '0xa8adfd2128c320af6b3369aae60e69a88e06dd0baf98122cae11ac15bebcaff6',
      price_changes: [
        {
          asset_id: '32029059041121237772501910512051792285371148723936508019755582547379001566932',
          price: '0.05',
          size: '0',
          side: 'BUY',
          hash: '2a784b3f6149b2430b8c21cf0f3302c9d6e5a8e3',
          best_bid: '0.99',
          best_ask: '1'
        }
      ],
      timestamp: '1778481000000',
      event_type: 'price_change'
    },
    // price_change with multiple changes for the same asset_id
    {
      market: '0xa8adfd2128c320af6b3369aae60e69a88e06dd0baf98122cae11ac15bebcaff6',
      price_changes: [
        {
          asset_id: '32029059041121237772501910512051792285371148723936508019755582547379001566932',
          price: '0.06',
          size: '120',
          side: 'BUY',
          hash: '548f622c40bb0fe7f21b58df0c1959c0b9fd6f4a',
          best_bid: '0.99',
          best_ask: '1'
        },
        {
          asset_id: '32029059041121237772501910512051792285371148723936508019755582547379001566932',
          price: '0.07',
          size: '80',
          side: 'SELL',
          hash: '816f43d037c549b5a9d4bf42dc1a6a3d41d4d31e',
          best_bid: '0.99',
          best_ask: '1'
        }
      ],
      timestamp: '1778481001000',
      event_type: 'price_change'
    },
    // best_bid_ask
    {
      market: '0xec006eb725b2454a3cf58d3bf43ddd95a03b019188c2286b3767454ec761d054',
      asset_id: '102872648555130809031488632355736527619427659766925788934870144378212124766731',
      best_bid: '0.48',
      best_ask: '0.51',
      spread: '0.03',
      timestamp: '1778480999944',
      event_type: 'best_bid_ask'
    },
    // best_bid_ask with zero top of book
    {
      market: '0xec006eb725b2454a3cf58d3bf43ddd95a03b019188c2286b3767454ec761d054',
      asset_id: '102872648555130809031488632355736527619427659766925788934870144378212124766731',
      best_bid: '0',
      best_ask: '0',
      spread: '0',
      timestamp: '1778480999945',
      event_type: 'best_bid_ask'
    },
    // last_trade_price
    {
      event_type: 'last_trade_price',
      asset_id: '50004092451487013519117521377876897159157506656261391593572775546589316505011',
      fee_rate_bps: '0',
      market: '0x7d325e7050162fe19c7d4dba4583cae55d1661f8b71ff6945916b8ba284eaa51',
      price: '0.60',
      size: '100',
      side: 'BUY',
      timestamp: '1778480999940',
      transaction_hash: 'abc123def456'
    },
    // last_trade_price sell side
    {
      event_type: 'last_trade_price',
      asset_id: '50004092451487013519117521377876897159157506656261391593572775546589316505011',
      fee_rate_bps: '0',
      market: '0x7d325e7050162fe19c7d4dba4583cae55d1661f8b71ff6945916b8ba284eaa51',
      price: '0.61',
      size: '25',
      side: 'SELL',
      timestamp: '1778480999950',
      transaction_hash: 'def456abc123'
    },
    // last_trade_price with empty transaction_hash (recorded 2026-12-14)
    {
      market: '0x017b68215ee806befa4ec0f099f64b4e5d000000000000000000000000000000',
      asset_id: '670353718844119417101202235456137816136169618692139727202482098536917762048',
      price: '0.3',
      size: '5',
      fee_rate_bps: '0',
      side: 'BUY',
      timestamp: '1797232778997',
      event_type: 'last_trade_price',
      transaction_hash: ''
    },
    // sport_result — no mapper, should emit nothing
    {
      gameId: 19439,
      leagueAbbreviation: 'soccer',
      slug: 'mci-liv-2025-02-03',
      homeTeam: 'MCI',
      awayTeam: 'LIV',
      status: 'InProgress',
      live: true,
      ended: false,
      score: '1-0',
      period: '1H',
      elapsed: '32:15'
    },
    // sport_result live shape — no mapper, should emit nothing
    {
      gameId: 5529405,
      leagueAbbreviation: 'challenger',
      homeTeam: 'Pierre Delage',
      awayTeam: 'Roman Andres Burruchaga',
      status: 'inprogress',
      eventState: {
        type: 'tennis',
        createdAt: '2026-05-13T14:55:46.551588084Z',
        updatedAt: '2026-05-13T14:55:46.551588084Z',
        score: '3-6, 6-4, 2-2',
        period: 'S3',
        live: true,
        ended: false,
        tournamentName: 'Challenger Bordeaux',
        tennisRound: 'Round of 32'
      },
      score: '3-6, 6-4, 2-2',
      period: 'S3',
      live: true,
      ended: false
    },
    // tick_size_change — no mapper, should emit nothing
    {
      event_type: 'tick_size_change',
      asset_id: '50004092451487013519117521377876897159157506656261391593572775546589316505011',
      market: '0x7d325e7050162fe19c7d4dba4583cae55d1661f8b71ff6945916b8ba284eaa51',
      old_tick_size: '0.01',
      new_tick_size: '0.001',
      timestamp: '1778480999940'
    },
    // new_market — no mapper, should emit nothing
    {
      id: '1031769',
      question: 'Will NVIDIA (NVDA) close above $240 end of January?',
      market: '0x311d0c4b6671ab54af4970c06fcf58662516f5168997bdda209ec3db5aa6b0c1',
      slug: 'nvda-above-240-on-january-30-2026',
      description: 'This market will resolve to "Yes" if the official closing price is above $240.',
      assets_ids: [
        '76043073756653678226373981964075571318267289248134717369284518995922789326425',
        '31690934263385727664202099278545688007799199447969475608906331829650099442770'
      ],
      outcomes: ['Yes', 'No'],
      event_message: {
        id: '125819',
        ticker: 'nvda-above-in-january-2026',
        slug: 'nvda-above-in-january-2026',
        title: 'Will NVIDIA (NVDA) close above ___ end of January?',
        description: 'This market will resolve to "Yes" if the official closing price is above the selected level.'
      },
      timestamp: '1766790415550',
      event_type: 'new_market',
      tags: ['stocks'],
      condition_id: '0x311d0c4b6671ab54af4970c06fcf58662516f5168997bdda209ec3db5aa6b0c1',
      active: true,
      clob_token_ids: [
        '76043073756653678226373981964075571318267289248134717369284518995922789326425',
        '31690934263385727664202099278545688007799199447969475608906331829650099442770'
      ],
      sports_market_type: '',
      line: '',
      game_start_time: '',
      order_price_min_tick_size: '0.01',
      group_item_title: 'NVDA above $240',
      taker_base_fee: '1000',
      fees_enabled: true,
      fee_schedule: {
        exponent: '1',
        rate: '0.07',
        taker_only: true,
        rebate_rate: '0.2'
      }
    },
    // market_resolved — no mapper, should emit nothing
    {
      id: '1031769',
      market: '0x311d0c4b6671ab54af4970c06fcf58662516f5168997bdda209ec3db5aa6b0c1',
      assets_ids: [
        '76043073756653678226373981964075571318267289248134717369284518995922789326425',
        '31690934263385727664202099278545688007799199447969475608906331829650099442770'
      ],
      winning_asset_id: '76043073756653678226373981964075571318267289248134717369284518995922789326425',
      winning_outcome: 'Yes',
      timestamp: '1766790415550',
      event_type: 'market_resolved',
      tags: ['stocks']
    }
  ]

  const mapper = createMapper('polymarket')

  for (const message of messages) {
    const mappedMessages = mapper.map(message, localTimestamp)
    snapshot(mappedMessages)
  }
})

test('Delta India maps trade event times, contract amounts, buyer role and empty quotes', () => {
  const now = new Date('2026-10-16T18:00:00Z')
  const trades = normalizeTrades('delta-india', now)
  const source = { type: 'trades', sy: 'BTC_INR', p: '8000000.1', s: 0.000001, r: 'm', t: 1792174097937549, ts: 1792174098002376 }
  const [trade] = [...trades.map(source, now)!]
  assert.equal(trade.amount, 0.000001)
  assert.equal(trade.side, 'sell')
  assert.equal(trade.timestamp.toISOString(), '2026-10-16T18:08:17.937Z')
  assert.equal(trade.timestamp.μs, 549)
  assert.strictEqual(trade.localTimestamp, now)
  assert.equal([...trades.map({ ...source, r: 't' }, now)!][0].side, 'buy')
  const bbo = normalizeBookTickers('delta-india', now)
  const [quote] = [...bbo.map({ type: 'ob_l1', sy: 'BTCUSD', ap: '0', as: '0', bp: null, bs: '', lts: source.t, ts: source.ts }, now)!]
  assert.equal(quote.askPrice, undefined)
  assert.equal(quote.bidPrice, undefined)
  assert.equal(quote.askAmount, undefined)
  assert.equal(quote.bidAmount, undefined)
  assert.equal(quote.timestamp.μs, 549)
})

test('Delta India books wait for snapshots before applying updates', () => {
  const now = new Date('2026-10-16T18:00:00Z')
  const books = normalizeBookChanges('delta-india', now)
  const update = { type: 'ob_updates', action: 'update', sy: 'BTCUSD', a: [['101', '0']], b: [['100', '2']], ts: 1792174097937549 }
  assert.deepEqual([...books.map(update, now)!], [])
  const [snapshot] = [...books.map({ ...update, action: 'snapshot' }, now)!]
  assert.equal(snapshot.isSnapshot, true)
  const [delta] = [...books.map(update, now)!]
  assert.equal(delta.isSnapshot, false)
  assert.deepEqual(delta.asks, [{ price: 101, amount: 0 }])
  assert.equal([...books.map({ ...update, action: 'snapshot' }, now)!][0].isSnapshot, true)
})

test('Delta India ticker mappings preserve zero values, option greeks and funding units', () => {
  const now = new Date('2026-10-16T18:00:00Z')
  const ts = 1792174097937549
  const ticker = {
    s: 'BTCUSD',
    m: '80000',
    ohlc: [80000, 80000, 80000, 80000],
    oi: ['1', '0'],
    q: ['1', '2', '3', '4', null],
    qiv: ['0.25', '0', '-0.1'],
    g: ['0', '0.1', '0.2', '-0.3', '0.4']
  }
  const derivative = normalizeDerivativeTickers('delta-india', now)
  const [initial] = [...derivative.map({ type: 'ticker', ts, sp: '79999', d: [ticker] }, now)!]
  assert.equal(initial.indexPrice, 79999)
  assert.equal(initial.openInterest, 1)
  assert.equal(initial.markPrice, undefined)
  const [mark] = [...derivative.map({ type: 'mark_price', sy: 'MARK:BTCUSD', p: '80001', ts: ts + 500 }, now)!]
  assert.equal(mark.markPrice, 80001)
  const [zero] = [...derivative.map({ type: 'ticker', ts: ts + 1000, sp: '79999', d: [{ ...ticker, oi: ['0', '0'] }] }, now)!]
  assert.equal(zero.openInterest, 0)
  assert.equal(zero.markPrice, 80001)
  assert.deepEqual(
    [...derivative.map({ type: 'ticker', ts: ts + 1500, sp: '79999', d: [{ ...ticker, m: '80002', oi: ['0', '0'] }] }, now)!],
    []
  )
  const [funding] = [...derivative.map({ type: 'funding_rate', sy: 'BTCUSD', fr: 0.01, nfr: 1792195200000000, ts: ts + 2000 }, now)!]
  assert.equal(funding.fundingRate, 0.0001)
  assert.equal(funding.fundingTimestamp!.toISOString(), '2026-10-17T00:00:00.000Z')
  assert.equal(
    [...derivative.map({ type: 'funding_rate', sy: 'BTCUSD', fr: 0, nfr: 1792195200000000, ts: ts + 3000 }, now)!][0].fundingRate,
    0
  )
  assert.deepEqual([...derivative.map({ type: 'mark_price', sy: 'MARK:C-BTC-80000-191026', p: '1', ts }, now)!], [])
  assert.deepEqual([...derivative.map({ type: 'ticker', ts, sp: '79999', d: [{ ...ticker, s: 'BTC_INR' }] }, now)!], [])
  const options = normalizeOptionsSummary('delta-india', now)
  const [option] = [
    ...options.map({ type: 'ticker', ts, sp: '79999', d: [{ ...ticker, s: 'C-BTC-80000-191026', oi: ['0', '0'] }, ticker] }, now)!
  ]
  assert.equal(option.expirationDate.toISOString(), '2026-10-19T12:00:00.000Z')
  assert.equal(option.strikePrice, 80000)
  assert.equal(option.optionType, 'call')
  assert.equal(option.bestAskPrice, 1)
  assert.equal(option.bestAskAmount, 2)
  assert.equal(option.bestBidPrice, 3)
  assert.equal(option.bestBidAmount, 4)
  assert.equal(option.bestAskIV, 0.25)
  assert.equal(option.bestBidIV, undefined)
  assert.equal(option.markIV, undefined)
  assert.equal(option.openInterest, 0)
  assert.equal(option.delta, 0)
  assert.equal(option.gamma, 0.1)
  assert.equal(option.rho, 0.2)
  assert.equal(option.theta, -0.3)
  assert.equal(option.vega, 0.4)
  assert.equal(option.underlyingIndex, '.DEXBTUSD')
  assert.equal(option.underlyingPrice, 79999)
  const [put] = [
    ...options.map(
      {
        type: 'ticker',
        ts,
        sp: null,
        d: [
          {
            ...ticker,
            s: 'P-ETH-3000-191026',
            q: [null, null, null, null, null],
            qiv: [null, null, null],
            g: [null, null, null, null, null]
          }
        ]
      },
      now
    )!
  ]
  assert.equal(put.optionType, 'put')
  assert.equal(put.expirationDate.toISOString(), '2026-10-19T12:00:00.000Z')
  assert.equal(put.underlyingIndex, '.DEETHUSD')
  assert.equal(put.underlyingPrice, undefined)
  assert.equal(put.delta, undefined)
  const [gold] = [...options.map({ type: 'ticker', ts, sp: '4100', d: [{ ...ticker, s: 'C-XAUT-4100-301026' }] }, now)!]
  assert.equal(gold.expirationDate.toISOString(), '2026-10-30T16:00:00.000Z')
})

test('MEXC Futures selects the recorded format at the November 30 UTC cutoff', (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-01T00:00:00Z') })
  const before = new Date('2026-11-29T23:59:59.999Z')
  const after = new Date('2026-11-30T00:00:00.000Z')
  const old = { channel: 'push.deal', symbol: 'BTC_USDT', data: [{ p: 100, v: 2, T: 1, t: 1795996799999, i: '9007199254740993' }] }
  const native = {
    channel: 'push.deal',
    symbol: 'BTC_USDT',
    ts: '1795996800000',
    deal: { p: '100', v: '2', t: 1, ts: '1795996800000', i: '9007199254740993' }
  }
  const [oldTrade] = createMapper('mexc-futures', before).map(old, before)
  const [newTrade] = createMapper('mexc-futures', after).map(native, after)
  assert.deepStrictEqual(newTrade, { ...oldTrade, timestamp: after, localTimestamp: after })
  for (const normalizer of [normalizeTrades, normalizeBookChanges, normalizeDerivativeTickers]) {
    assert.deepStrictEqual(normalizer.getSwitchDates('mexc-futures'), [after])
  }
})

test('map MEXC Futures Protobuf single and batched trades preserves ids and aggressor side', () => {
  const localTimestamp = new Date('2026-11-30T00:00:00Z')
  const mapper = createMapper('mexc-futures', localTimestamp)
  const deal = { p: '83232.2', v: '0.25', t: 1, ts: '1795996800000', i: '9223372036854775807' }
  const [buy] = mapper.map({ channel: 'push.deal', symbol: 'BTC_USDT', deal }, localTimestamp)
  assert.deepStrictEqual(buy, {
    type: 'trade',
    symbol: 'BTC_USDT',
    exchange: 'mexc-futures',
    id: deal.i,
    price: 83232.2,
    amount: 0.25,
    side: 'buy',
    timestamp: localTimestamp,
    localTimestamp
  })
  const trades = mapper.map(
    { channel: 'push.deal', symbol: 'BTC_USDT', deals: { deals: [deal, { ...deal, t: 2, i: '9223372036854775806' }] } },
    localTimestamp
  )
  assert.deepStrictEqual(trades, [buy, { ...buy, side: 'sell', id: '9223372036854775806' }])
  assert.deepStrictEqual(mapper.map({ channel: 'push.deal', symbol: 'BTC_USDT', deals: {} }, localTimestamp), [])
})

test('map MEXC Futures Protobuf buffers depth, deletes levels and preserves the raw snapshot', () => {
  const localTimestamp = new Date('2026-11-30T00:00:00Z')
  const mapper = createMapper('mexc-futures', localTimestamp)
  const update = {
    channel: 'push.depth',
    symbol: 'BTC_USDT',
    ts: '1795996800000',
    depthMerge: {
      beginVersion: '100',
      endVersion: '102',
      bids: [
        { price: '100', vol: '0' },
        { price: '99', vol: '3' }
      ]
    }
  }
  assert.deepStrictEqual(mapper.map(update, localTimestamp), [])
  const snapshot = {
    channel: 'push.depth.snapshot',
    symbol: 'BTC_USDT',
    generated: true,
    data: { version: 100, timestamp: 1795996800000, bids: [[100, 2, 1]], asks: [[101, 1, 1]] }
  }
  const raw = structuredClone(snapshot)
  const [book] = mapper.map(snapshot, localTimestamp)
  assert.deepStrictEqual(book, {
    type: 'book_change',
    symbol: 'BTC_USDT',
    exchange: 'mexc-futures',
    isSnapshot: true,
    bids: [{ price: 99, amount: 3 }],
    asks: [{ price: 101, amount: 1 }],
    timestamp: localTimestamp,
    localTimestamp
  })
  assert.deepStrictEqual(snapshot, raw)
  const [delta] = mapper.map(
    { ...update, depthMerge: { beginVersion: '103', endVersion: '104', asks: [{ price: '101', vol: '0' }] } },
    localTimestamp
  )
  assert.deepStrictEqual(delta, { ...book, isSnapshot: false, bids: [], asks: [{ price: 101, amount: 0 }] })
  assert.deepStrictEqual(mapper.map(update, localTimestamp), [])
})

test('map MEXC Futures Protobuf tickers carries funding state and preserves zero open interest', () => {
  const localTimestamp = new Date('2026-11-30T00:00:00Z')
  const mapper = createMapper('mexc-futures', localTimestamp)
  assert.deepStrictEqual(
    mapper.map(
      { channel: 'push.funding.rate', symbol: 'BTC_USDT', fundingRate: { rate: '0', nextSettleTime: '1795996800000' } },
      localTimestamp
    ),
    []
  )
  const ticker = {
    channel: 'push.ticker',
    symbol: 'BTC_USDT',
    tickerDetail: { lastPrice: '83232.2', holdVol: '123', indexPrice: '83279.1', fairPrice: '83234.7', timestamp: '1795996800000' }
  }
  const [initial] = mapper.map(ticker, localTimestamp)
  assert.deepStrictEqual(initial, {
    type: 'derivative_ticker',
    symbol: 'BTC_USDT',
    exchange: 'mexc-futures',
    lastPrice: 83232.2,
    openInterest: 123,
    indexPrice: 83279.1,
    markPrice: 83234.7,
    fundingRate: 0,
    fundingTimestamp: localTimestamp,
    predictedFundingRate: undefined,
    timestamp: localTimestamp,
    localTimestamp
  })
  const [updated] = mapper.map({ ...ticker, tickerDetail: { ...ticker.tickerDetail, holdVol: '0' } }, localTimestamp)
  assert.deepStrictEqual(updated, { ...initial, openInterest: 0 })
  assert.deepStrictEqual(
    mapper.map(
      { channel: 'push.ticker', symbol: 'UNOPENED_USDT', tickerDetail: { lastPrice: '0', holdVol: '0', timestamp: '1795996800000' } },
      localTimestamp
    ),
    []
  )
})

test('map recorded hyperliquid l2 updates, which remove levels by their position in the book', () => {
  // Consecutive xyz:LRCX messages from the Tokyo recorder minute 2026-12-08 00:00 UTC.
  const recordedLines = [
    `2026-12-08T00:00:03.7427293Z {"channel":"l2","data":{"s":{"coin":"xyz:LRCX","time":1796688003183,"levels":[[{"px":"189.4","sz":"0.07","n":1},{"px":"189.3","sz":"5.28","n":1},{"px":"189.29","sz":"0.07","n":1},{"px":"189.25","sz":"1.73","n":1},{"px":"189.22","sz":"9.66","n":1},{"px":"189.21","sz":"9.53","n":1},{"px":"189.19","sz":"26.42","n":1},{"px":"189.05","sz":"26.44","n":1},{"px":"188.98","sz":"0.1","n":1},{"px":"188.87","sz":"26.47","n":1},{"px":"188.77","sz":"1.61","n":1},{"px":"188.56","sz":"26.51","n":1},{"px":"188.24","sz":"527.15","n":1},{"px":"188.19","sz":"26.56","n":1},{"px":"188.0","sz":"15.79","n":1},{"px":"187.3","sz":"8.68","n":1},{"px":"187.2","sz":"0.12","n":1},{"px":"186.9","sz":"0.69","n":1},{"px":"186.11","sz":"15.79","n":1},{"px":"186.09","sz":"17.48","n":1}],[{"px":"189.71","sz":"7.0","n":2},{"px":"189.74","sz":"5.27","n":1},{"px":"189.75","sz":"5.34","n":2},{"px":"189.77","sz":"9.55","n":1},{"px":"189.82","sz":"9.64","n":1},{"px":"189.84","sz":"0.07","n":1},{"px":"189.87","sz":"7.8","n":1},{"px":"189.94","sz":"6.01","n":1},{"px":"189.97","sz":"26.31","n":1},{"px":"190.0","sz":"0.12","n":1},{"px":"190.21","sz":"26.28","n":1},{"px":"190.36","sz":"0.09","n":1},{"px":"190.5","sz":"0.1","n":1},{"px":"190.57","sz":"26.23","n":1},{"px":"190.61","sz":"1.59","n":1},{"px":"190.65","sz":"26.22","n":1},{"px":"190.92","sz":"523.77","n":1},{"px":"190.93","sz":"26.18","n":1},{"px":"191.81","sz":"15.79","n":1},{"px":"192.4","sz":"0.07","n":1}]]}}}`,
    `2026-12-08T00:00:03.8478267Z {"channel":"l2","data":{"u":{"c":"xyz:LRCX","t":1796688003183,"l":[[{"p":"189.21","s":"9.53"},{"p":"186.09","s":"17.48"}],[{"p":"192.4","s":"0.07"}]],"r":[[6,3],[5]]}}}`,
    `2026-12-08T00:00:04.0754511Z {"channel":"l2","data":{"u":{"c":"xyz:LRCX","t":1796688003691,"l":[[{"p":"189.26","s":"5.28"},{"p":"189.2","s":"5.29"}],[{"p":"192.72","s":"8.44"},{"p":"193.58","s":"7.0"},{"p":"193.65","s":"16.8"}]],"r":[[19,18],[3,4,7]]}}}`,
    `2026-12-08T00:00:04.6458768Z {"channel":"l2","data":{"u":{"c":"xyz:LRCX","t":1796688004208,"l":[[{"p":"189.3","s":"7.01"},{"p":"189.23","s":"5.28"},{"p":"189.22","s":"58.58"}],[{"p":"189.72","s":"9.65"},{"p":"189.75","s":"14.88"},{"p":"189.86","s":"5.27"}]],"r":[[19],[18,19]]}}}`
  ]
  const localTimestamp = new Date('2026-12-14T00:00:00.000Z')
  const mapper = createMapper('hyperliquid', localTimestamp)
  const [[book], ...updates] = recordedLines.map((line) => mapper.map(JSON.parse(line.slice(line.indexOf(' ') + 1)), localTimestamp))
  assert.deepStrictEqual([book.symbol, book.isSnapshot, book.bids.length, book.asks.length], ['XYZ:LRCX', true, 20, 20])
  snapshot(updates)
})

test('map backpack depth updates received before the snapshot into the snapshot', () => {
  const localTimestamp = new Date('2026-10-30T14:16:14Z')
  const mapper = createMapper('backpack')
  const depth = (U: number, u: number, b: string[][], a: string[][]) => ({
    stream: 'depth.MU.US_USDC_PERP',
    data: { s: 'MU.US_USDC_PERP', U, u, E: 1793369773514033 + u, a, b }
  })
  const messages = [
    depth(99, 100, [], [['101', '9']]),
    // Recorded REST snapshots drop trailing zeros ("99") while depth keeps them ("99.00").
    depth(101, 102, [['99.00', '0.000']], [['101.00', '5']]),
    {
      stream: 'depthSnapshot.MU.US_USDC_PERP',
      generated: true,
      data: {
        asks: [['101', '3']],
        bids: [
          ['99', '1'],
          ['98', '2']
        ],
        lastUpdateId: '100',
        timestamp: 1793369773514033
      }
    },
    depth(103, 103, [['98.00', '4']], [])
  ]
  snapshot(messages.map((message) => mapper.map(message, localTimestamp)))
})

test('map bingx negative residue of a cleared level to zero', () => {
  // Recorded update of 2026-12-01 03:00.
  const data = { action: 'update', lastUpdateId: 100, bids: {}, asks: { '0.000001394': '-0.0000000260770320892334' } }
  const message = { code: 0, timestamp: 1796094000456, dataType: 'CAT-USDT@incrDepth', data }
  const [bookChange] = createMapper('bingx').map(message, new Date('2026-12-01T03:00:00.500Z'))
  assert.deepStrictEqual(bookChange.asks, [{ price: 0.000001394, amount: 0 }])
})

test('phemex requests spot, coin-margined and linear perpetual symbols on their own channels', () => {
  // Names of perpetuals can start like a spot symbol (s) or a scaled one (c, u100).
  const symbols = [
    'sBTCUSDT',
    'SBTCUSDT',
    'SONYUSDT',
    'SNXXUSDT',
    'BTCUSDC',
    'BTCUSD',
    'cADAUSD',
    'CADAUSD',
    'u1000BONKUSDT',
    'SIRENPUSD',
    'OPUSD'
  ]
  const localTimestamp = new Date('2026-09-25')
  snapshot(
    Object.fromEntries(
      symbols.map((symbol) => [
        symbol,
        [normalizeTrades, normalizeBookChanges, normalizeDerivativeTickers]
          .flatMap((normalize) => normalize('phemex', localTimestamp).getFilters([symbol]))
          .map((filter) => `${filter.channel} ${filter.symbols}`)
      ])
    )
  )
})

test('map deribit negative prices only for combinations of instruments', () => {
  const mapper = createMapper('deribit')
  const markPrices = ['SOL_USDC-RRITM-26MAR27-64_76', 'SOL_USDC-26MAR27'].map((instrument_name) => {
    const data = { instrument_name, mark_price: -12.1675, combo_state: 'active', index_price: 70, timestamp: 1795996800000 }
    const messages = mapper.map({ params: { channel: `ticker.${instrument_name}.raw`, data } }, new Date('2026-11-30T00:00:00.000Z'))
    return messages.find((message) => message.type === 'derivative_ticker').markPrice
  })
  assert.deepStrictEqual(markPrices, [-12.1675, undefined])
})
