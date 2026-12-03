import { describe, test } from 'node:test'
import { normalizeBookChanges, normalizeBookTickers, normalizeDerivativeTickers, normalizeOptionsSummary } from '../dist/index.js'
import { BitfinexRealTimeFeed } from '../dist/realtimefeeds/bitfinex.js'
import type { Filter } from '../dist/types.js'
import { assert } from './assertions.ts'

class TestBitfinexRealTimeFeed extends BitfinexRealTimeFeed {
  map(filters: Filter<string>[]) {
    return this.mapToSubscribeMessages(filters)
  }
}

const localTimestamp = new Date('2026-11-30T00:00:00.000Z')

function mapOne(mapper: { map(message: any, localTimestamp: Date): any }, message: any, at = localTimestamp) {
  return [...mapper.map(message, at)!][0]
}

function pick(value: any, keys: string[]) {
  return Object.fromEntries(keys.map((key) => [key, value[key]]))
}

describe('numeric values', () => {
  test('derivative tickers keep real zeros and do not turn null or placeholder zeros into values', () => {
    const htx = mapOne(normalizeDerivativeTickers('huobi-dm-linear-swap', localTimestamp), {
      op: 'notify',
      topic: 'public.BTC-USDT.funding_rate',
      ts: 1795996800156,
      data: [{ contract_code: 'BTC-USDT', funding_rate: '0.0001', estimated_rate: null, settlement_time: '1796025600000' }]
    })
    assert.strictEqual(htx.fundingRate, 0.0001)
    assert.strictEqual(htx.predictedFundingRate, undefined)

    const cf = mapOne(normalizeDerivativeTickers('cryptofacilities', localTimestamp), {
      feed: 'ticker',
      product_id: 'PF_EURUSD',
      time: 1795996800005,
      last: 0,
      openInterest: 5126,
      index: 1.0933,
      markPrice: 1.0922,
      funding_rate: -0.00005,
      funding_rate_prediction: -0.00011,
      next_funding_rate_time: 1796000400000
    })
    assert.strictEqual(cf.lastPrice, undefined)
    assert.strictEqual(cf.openInterest, 5126)

    // Synthetic: a cached openInterest must drop to 0 instead of keeping the previous value.
    const kucoin = normalizeDerivativeTickers('kucoin-futures', localTimestamp)
    const contractDetails = (openInterest: string) => ({
      subject: 'contractDetails',
      topic: '/contract/instrument:XBTUSDTM',
      data: { symbol: 'XBTUSDTM', openInterest }
    })
    const markIndex = (timestamp: number) => ({
      subject: 'mark.index.price',
      topic: '/contract/instrument:XBTUSDTM',
      data: { granularity: 1000, indexPrice: 90000, markPrice: 90001, timestamp }
    })
    mapOne(kucoin, contractDetails('125'))
    const kucoinFirst = mapOne(kucoin, markIndex(1795996801000))
    assert.strictEqual(kucoinFirst.openInterest, 125)
    assert.strictEqual(kucoinFirst.timestamp.toISOString(), '2026-11-30T00:00:01.000Z')
    mapOne(kucoin, contractDetails('0'))
    const kucoinZero = mapOne(kucoin, markIndex(1795996802000))
    assert.strictEqual(kucoinZero.openInterest, 0)
    assert.strictEqual(kucoinZero.timestamp.toISOString(), '2026-11-30T00:00:02.000Z')
  })

  test('derivative ticker semantics: KuCoin mark.index.price timestamps, OKX zero OI, Deribit spot/combo, Bitfinex status, Crypto.com filters', () => {
    // Recorded KuCoin Futures mark.index.price (2026-12-01 12:00): advances timestamp every second after a 60s funding.rate message.
    const kucoin = normalizeDerivativeTickers('kucoin-futures', localTimestamp)
    const kucoinFunding = mapOne(kucoin, {
      subject: 'funding.rate',
      topic: '/contract/instrument:XBTUSDTM',
      data: { fundingRate: 0.0001, granularity: 60000, timestamp: 1796126400000 }
    })
    assert.strictEqual(kucoinFunding.timestamp.toISOString(), '2026-12-01T12:00:00.000Z')
    const kucoinMark = mapOne(kucoin, {
      subject: 'mark.index.price',
      topic: '/contract/instrument:XBTUSDTM',
      data: { markPrice: 90001, indexPrice: 90000, granularity: 1000, timestamp: 1796126445000 }
    })
    assert.strictEqual(kucoinMark.timestamp.toISOString(), '2026-12-01T12:00:45.000Z')

    // OKX V5 openInterest: literal "0" replaces a previous positive value and advances timestamp.
    const okx = normalizeDerivativeTickers('okex-futures', localTimestamp)
    const okxNonZero = mapOne(okx, {
      arg: { channel: 'open-interest', instId: 'BTC-USD-261127' },
      data: [{ instId: 'BTC-USD-261127', instType: 'FUTURES', oi: '42', oiCcy: '1', ts: '1796126401000' }]
    })
    assert.strictEqual(okxNonZero.openInterest, 42)
    const okxZero = mapOne(okx, {
      arg: { channel: 'open-interest', instId: 'BTC-USD-261127' },
      data: [{ instId: 'BTC-USD-261127', instType: 'FUTURES', oi: '0', oiCcy: '0', ts: '1796126402000' }]
    })
    assert.strictEqual(okxZero.openInterest, 0)
    assert.strictEqual(okxZero.timestamp.toISOString(), '2026-12-01T12:00:02.000Z')

    // Recorded Deribit (2026-12-01 00:00): spot pairs are excluded, futures spreads without open_interest are kept, combos are uppercased.
    const deribit = normalizeDerivativeTickers('deribit', localTimestamp)
    assert.deepStrictEqual(
      [
        ...deribit.map(
          {
            params: {
              channel: 'ticker.ZORA_USDC.raw',
              data: {
                instrument_name: 'ZORA_USDC',
                index_price: 0.004448,
                mark_price: 0.004448,
                last_price: 0.00868,
                timestamp: 1796083200586
              }
            }
          },
          localTimestamp
        )!
      ],
      []
    )
    const deribitSpread = mapOne(deribit, {
      params: {
        channel: 'ticker.BTC-FS-25DEC26_3DEC26.raw',
        data: {
          instrument_name: 'BTC-FS-25DEC26_3DEC26',
          mark_price: 0,
          index_price: 59500,
          timestamp: 1796083200600
        }
      }
    })
    assert.strictEqual(deribitSpread.symbol, 'BTC-FS-25DEC26_3DEC26')
    assert.strictEqual(deribitSpread.markPrice, 0)
    const deribitCombo = mapOne(deribit, {
      params: {
        channel: 'ticker.XRP_USDC-CS-25DEC26-1d6_2d2.raw',
        data: {
          instrument_name: 'XRP_USDC-CS-25DEC26-1d6_2d2',
          combo_state: 'active',
          mark_price: 0.014,
          index_price: 0.942,
          timestamp: 1796083200700
        }
      }
    })
    assert.strictEqual(deribitCombo.symbol, 'XRP_USDC-CS-25DEC26-1D6_2D2')
    assert.deepStrictEqual(
      deribit.getFilters([
        deribitCombo.symbol,
        'XRP_USDC-CDIAG-26MAR27_25DEC26-1D3_1D25',
        'MATIC_USDC-9MAR24-1D02-C',
        'BTC-FS-25DEC26_3DEC26'
      ]),
      [
        {
          channel: 'ticker',
          symbols: [
            'XRP_USDC-CS-25DEC26-1d6_2d2',
            'XRP_USDC-CDIAG-26MAR27_25DEC26-1d3_1d25',
            'MATIC_USDC-9MAR24-1d02-C',
            'BTC-FS-25DEC26_3DEC26'
          ]
        }
      ]
    )

    // Recorded Bitfinex Derivatives status (2026-12-01 04:00): DERIV_PRICE (book mid) and NEXT_FUNDING_ACCRUED stay undefined; SPOT_PRICE stays indexPrice.
    const bitfinexDeriv = mapOne(normalizeDerivativeTickers('bitfinex-derivatives', localTimestamp), [
      1,
      [
        null,
        null,
        60610.946506255,
        60563.5,
        null,
        null,
        null,
        1796112000000,
        0.00038036,
        4590,
        null,
        0.00017913,
        null,
        null,
        60566.4014,
        null,
        null,
        8893.21576361
      ],
      1,
      1796097600296,
      'status',
      'BTCF0:USTF0'
    ])
    assert.deepStrictEqual(
      pick(bitfinexDeriv, ['lastPrice', 'predictedFundingRate', 'indexPrice', 'markPrice', 'fundingRate', 'openInterest']),
      {
        lastPrice: undefined,
        predictedFundingRate: undefined,
        indexPrice: 60563.5,
        markPrice: 60566.4014,
        fundingRate: 0.00017913,
        openInterest: 8893.21576361
      }
    )

    // Crypto.com estimatedfunding forecasts the next 4h block (not next hourly settlement) and is excluded from derivative_ticker filters/canHandle.
    const cryptoCom = normalizeDerivativeTickers('crypto-com', localTimestamp)
    assert.strictEqual(
      cryptoCom.getFilters(['BTCUSD-PERP']).some((f) => f.channel === 'estimatedfunding'),
      false
    )
    assert.strictEqual(
      cryptoCom.canHandle({
        result: { channel: 'estimatedfunding', instrument_name: 'BTCUSD-PERP', data: [{ v: '0.00001', t: 1796097599000 }] }
      }),
      false
    )
  })

  test('Bitfinex book_ticker keeps L1 prices without 25-level sizes and subscribes to ticker live', () => {
    const spotTicker = mapOne(normalizeBookTickers('bitfinex', localTimestamp), [
      1,
      [59602, 5.33744419, 59628, 7.0204809, 0, 0, 59610, 100, 60000, 59000],
      1,
      1796083216058,
      'ticker',
      'BTCUSD'
    ])
    assert.deepStrictEqual(pick(spotTicker, ['bidPrice', 'bidAmount', 'askPrice', 'askAmount']), {
      bidPrice: 59602,
      bidAmount: undefined,
      askPrice: 59628,
      askAmount: undefined
    })

    const feed = new TestBitfinexRealTimeFeed('bitfinex', [], undefined)
    assert.deepStrictEqual(feed.map(normalizeBookTickers('bitfinex', localTimestamp).getFilters(['BTCUSD'])), [
      { event: 'conf', flags: 32768 | 65536 },
      { event: 'subscribe', channel: 'ticker', symbol: 'tBTCUSD' }
    ])
  })

  const bookTickerCases = [
    {
      name: 'Polymarket best_ask "1" with no asks in the book',
      exchange: 'polymarket',
      message: { event_type: 'best_bid_ask', asset_id: '123', best_bid: '0', best_ask: '1', timestamp: '1795996800000' },
      expected: { bidPrice: undefined, bidAmount: undefined, askPrice: undefined, askAmount: undefined }
    },
    {
      name: 'Aster EVAAUSDT empty ask "0.000000" / "0.0"',
      exchange: 'aster',
      message: { data: { s: 'EVAAUSDT', b: '7.83401', B: '41', a: '0.000000', A: '0.0', E: 1795996801689 } },
      expected: { bidPrice: 7.83401, bidAmount: 41, askPrice: undefined, askAmount: undefined }
    },
    {
      name: 'KuCoin Futures SHEINHKDUSDTM empty bid "0" / 0',
      exchange: 'kucoin-futures',
      message: {
        topic: '/contractMarket/tickerV2:SHEINHKDUSDTM',
        data: { bestBidPrice: '0', bestBidSize: 0, bestAskPrice: '35.49', bestAskSize: 10, ts: 1795996808092000000 }
      },
      expected: { bidPrice: undefined, bidAmount: undefined, askPrice: 35.49, askAmount: 10 }
    },
    {
      name: 'Bitfinex ALKN:USD prices next to zero sizes',
      exchange: 'bitfinex',
      message: [1, [1, 0, 1, 0, 0, 0, 1, 0, 1, 1], 1, 1795996800168, 'ticker', 'ALKN:USD'],
      expected: { bidPrice: undefined, bidAmount: undefined, askPrice: undefined, askAmount: undefined }
    },
    {
      name: 'Kraken ABBVx/USD bid price next to bid_qty 0',
      exchange: 'kraken',
      message: {
        channel: 'ticker',
        type: 'snapshot',
        data: [
          { symbol: 'ABBVx/USD', bid: 293.44269, bid_qty: 0, ask: 296.66851, ask_qty: 0.013631, timestamp: '2026-11-27T22:00:30.604426Z' }
        ]
      },
      expected: { bidPrice: undefined, bidAmount: undefined, askPrice: 296.66851, askAmount: 0.013631 }
    },
    {
      name: 'Binance REU empty ask "0.00000000"',
      exchange: 'binance',
      message: {
        stream: 'reu@bookTicker',
        data: { u: 41218382, s: 'REU', b: '0.21950000', B: '175.80000000', a: '0.00000000', A: '0.00000000' }
      },
      expected: { bidPrice: 0.2195, bidAmount: 175.8, askPrice: undefined, askAmount: undefined }
    },
    {
      name: 'Gate.io ETH_RLUSD empty ask "" / ""',
      exchange: 'gate-io',
      message: {
        channel: 'spot.book_ticker',
        result: { t: 1796094008773, u: 126762651, s: 'ETH_RLUSD', b: '1688.8', B: '2.9595', a: '', A: '' }
      },
      expected: { bidPrice: 1688.8, bidAmount: 2.9595, askPrice: undefined, askAmount: undefined }
    },
    {
      name: 'Deribit futures spread bid at price 0',
      exchange: 'deribit',
      message: {
        params: {
          channel: 'ticker.BTC-FS-25DEC26_PERP.100ms',
          data: {
            instrument_name: 'BTC-FS-25DEC26_PERP',
            best_bid_price: 0,
            best_bid_amount: 6190,
            best_ask_price: 0,
            best_ask_amount: 0,
            timestamp: 1795996800000
          }
        }
      },
      expected: { bidPrice: 0, bidAmount: 6190, askPrice: undefined, askAmount: undefined }
    }
  ] as const

  for (const { name, exchange, message, expected } of bookTickerCases) {
    test(`book_ticker side with zero or empty size is absent: ${name}`, () => {
      const bookTicker = mapOne(normalizeBookTickers(exchange, localTimestamp), message)
      assert.deepStrictEqual(pick(bookTicker, Object.keys(expected)), expected)
    })
  }

  test('option summaries keep real zero greeks, open interest and mark price, and gate side IV on quote side presence', () => {
    // Recorded Bybit SKHY-3DEC26-90-P-USDT (2026-12-03 12:00): no quotes, mark price "0" with mark IV 1.4839.
    const bybit = mapOne(normalizeOptionsSummary('bybit-options', localTimestamp), {
      topic: 'tickers.SKHY-3DEC26-90-P-USDT',
      ts: 1796299200132,
      type: 'snapshot',
      data: {
        symbol: 'SKHY-3DEC26-90-P-USDT',
        bidPrice: '0',
        bidSize: '0',
        bidIv: '0',
        askPrice: '0',
        askSize: '0',
        askIv: '0',
        lastPrice: '0',
        markPrice: '0',
        indexPrice: '135.07349971',
        markPriceIv: '1.4839',
        underlyingPrice: '135.07356917',
        openInterest: '0',
        delta: '0',
        gamma: '0.00000001',
        vega: '0.00000001',
        theta: '-0.00000001'
      }
    })
    assert.deepStrictEqual(
      pick(bybit, ['bestBidPrice', 'bestBidIV', 'bestAskPrice', 'bestAskIV', 'lastPrice', 'openInterest', 'markPrice', 'markIV', 'delta']),
      {
        bestBidPrice: undefined,
        bestBidIV: undefined,
        bestAskPrice: undefined,
        bestAskIV: undefined,
        lastPrice: undefined,
        openInterest: 0,
        markPrice: 0,
        markIV: 1.4839,
        delta: 0
      }
    )

    // Recorded Deribit SOL_USDC-25DEC26-30-P (2026-12-01 00:00:01): stale bid_iv sent while bid side is empty must be undefined.
    const deribit = mapOne(normalizeOptionsSummary('deribit', localTimestamp), {
      jsonrpc: '2.0',
      method: 'subscription',
      params: {
        channel: 'ticker.SOL_USDC-25DEC26-30-P.raw',
        data: {
          timestamp: 1796083200218,
          state: 'open',
          greeks: { delta: -0.00146, gamma: 2.1e-4, vega: 8.9e-4, theta: -0.00221, rho: -8.0e-5 },
          index_price: 72.4903,
          instrument_name: 'SOL_USDC-25DEC26-30-P',
          last_price: 0.01,
          open_interest: 3950.0,
          mark_price: 0.0103,
          best_ask_price: 0.1,
          best_bid_price: 0.0,
          mark_iv: 121.12,
          bid_iv: 120.81,
          ask_iv: 157.59,
          underlying_price: 72.4634,
          underlying_index: 'SOL_USDC-25DEC26',
          best_ask_amount: 10.0,
          best_bid_amount: 0.0
        }
      }
    })
    assert.deepStrictEqual(pick(deribit, ['bestBidPrice', 'bestBidAmount', 'bestBidIV', 'bestAskPrice', 'bestAskAmount', 'bestAskIV']), {
      bestBidPrice: undefined,
      bestBidAmount: undefined,
      bestBidIV: undefined,
      bestAskPrice: 0.1,
      bestAskAmount: 10,
      bestAskIV: 157.59
    })

    // Recorded Crypto Facilities OF_ETHUSD_261127_1900_P (2026-11-27 08:00, expiry): mark_iv 0.0 means no IV.
    const cf = mapOne(normalizeOptionsSummary('cryptofacilities', localTimestamp), {
      time: 1795766400022,
      product_id: 'OF_ETHUSD_261127_1900_P',
      greeks: { delta: -1.0, gamma: null, theta: null, vega: null, rho: null },
      bid_iv: 0.0,
      ask_iv: 0.0,
      mark_iv: 0.0,
      feed: 'ticker',
      bid: 0.0,
      ask: 0.0,
      bid_size: 0.0,
      ask_size: 0.0,
      index: 1733.36,
      last: 0.0,
      pair: 'ETH:USD',
      openInterest: 0.0,
      markPrice: 169.69881510122,
      maturityTime: 1795766400000
    })
    assert.deepStrictEqual(pick(cf, ['markIV', 'markPrice', 'openInterest', 'delta', 'gamma']), {
      markIV: undefined,
      markPrice: 169.69881510122,
      openInterest: 0,
      delta: -1,
      gamma: undefined
    })

    // Recorded OKX V5 ETH-USD_UM-261204-2500-C (2026-11-30 00:00): the ask left the tickers channel before
    // a delayed opt-summary arrived; stale askVol next to an empty ask side must be undefined.
    const okx = normalizeOptionsSummary('okex-options', localTimestamp)
    mapOne(okx, {
      arg: { channel: 'tickers', instId: 'ETH-USD_UM-261204-2500-C' },
      data: [{ instId: 'ETH-USD_UM-261204-2500-C', bidPx: '0.02', bidSz: '10', askPx: '', askSz: '0', last: '0', ts: '1795996801967' }]
    })
    const okxSummary = mapOne(okx, {
      arg: { channel: 'opt-summary', uly: 'ETH-USD_UM' },
      data: [
        {
          instId: 'ETH-USD_UM-261204-2500-C',
          uly: 'ETH-USD_UM',
          delta: '0',
          gamma: '0',
          vega: '0',
          theta: '0',
          markVol: '1.45',
          bidVol: '0.74',
          askVol: '1.50391324',
          ts: '1795996801533'
        }
      ]
    })
    assert.deepStrictEqual(pick(okxSummary, ['bestBidPrice', 'bestBidIV', 'bestAskPrice', 'bestAskIV', 'lastPrice', 'delta']), {
      bestBidPrice: 0.02,
      bestBidIV: 0.74,
      bestAskPrice: undefined,
      bestAskIV: undefined,
      lastPrice: undefined,
      delta: 0
    })

    // Binance European Options V2: XAU/XAG expire at 17:00 America/New_York (EDT 21:00 UTC / EST 22:00 UTC); crypto expires at 08:00 UTC.
    const binanceV2 = normalizeOptionsSummary('binance-european-options', localTimestamp)
    const mapBinanceV2 = (symbol: string) =>
      mapOne(binanceV2, {
        stream: `${symbol.split('-')[0].toLowerCase()}usdt@optionMarkPrice`,
        data: [
          {
            s: symbol,
            mp: '10',
            E: 1796169600000,
            i: '2600',
            bo: '9.5',
            ao: '10.5',
            bq: '0',
            aq: '5',
            b: '0.35',
            a: '0.40',
            d: '0.5',
            t: '-0.1',
            g: '0.01',
            v: '0.2',
            vo: '0.38'
          }
        ]
      })
    const xauSummer = mapBinanceV2('XAU-260805-2600-C')
    assert.strictEqual(xauSummer.expirationDate.toISOString(), '2026-08-05T21:00:00.000Z')
    assert.deepStrictEqual(pick(xauSummer, ['bestBidPrice', 'bestBidAmount', 'bestBidIV', 'bestAskPrice', 'bestAskAmount', 'bestAskIV']), {
      bestBidPrice: undefined,
      bestBidAmount: undefined,
      bestBidIV: undefined,
      bestAskPrice: 10.5,
      bestAskAmount: 5,
      bestAskIV: 0.4
    })
    assert.strictEqual(mapBinanceV2('XAG-261202-39-C').expirationDate.toISOString(), '2026-12-02T22:00:00.000Z')
    assert.strictEqual(mapBinanceV2('XAU-260308-2600-C').expirationDate.toISOString(), '2026-03-08T21:00:00.000Z')
    assert.strictEqual(mapBinanceV2('XAU-261101-2600-C').expirationDate.toISOString(), '2026-11-01T22:00:00.000Z')
    assert.strictEqual(mapBinanceV2('BTC-261202-90000-C').expirationDate.toISOString(), '2026-12-02T08:00:00.000Z')

    // Recorded Binance European Options V1 ETH-230602-1400-P (2023-06-02 00:00):
    // negative IV placeholder "-0.00000001" next to a valid ask must map to undefined, while real zero greeks stay 0.
    const binanceV1 = mapOne(
      normalizeOptionsSummary('binance-european-options', new Date('2023-06-02T00:00:05.963Z')),
      {
        stream: 'ETH-230602-1400-P@ticker',
        data: {
          e: '24hrTicker',
          E: 1685664005331,
          s: 'ETH-230602-1400-P',
          c: '0.1',
          bo: '0',
          ao: '1.5',
          bq: '0',
          aq: '30',
          b: '-0.00000001',
          a: '-0.00000001',
          d: '0',
          t: '0',
          g: '0',
          v: '0',
          vo: '1.05',
          mp: '0.1'
        }
      },
      new Date('2023-06-02T00:00:05.963Z')
    )
    assert.deepStrictEqual(
      pick(binanceV1, ['bestAskPrice', 'bestAskAmount', 'bestAskIV', 'bestBidPrice', 'bestBidIV', 'delta', 'gamma', 'vega', 'theta']),
      {
        bestAskPrice: 1.5,
        bestAskAmount: 30,
        bestAskIV: undefined,
        bestBidPrice: undefined,
        bestBidIV: undefined,
        delta: 0,
        gamma: 0,
        vega: 0,
        theta: 0
      }
    )
  })

  test('HTX options: mark_price 0 is unpriced, greeks of a priced option keep real zeros', () => {
    const htx = normalizeOptionsSummary('huobi-dm-options', localTimestamp)
    // Recorded BTC-USDT-201211-P-15000 (2020-12-01 12:00): bid present, mark price, mark IV and greeks all 0.
    const unpriced = mapOne(htx, {
      ch: 'market.BTC-USDT-201211-P-15000.option_market_index',
      generated: true,
      data: {
        contract_code: 'BTC-USDT-201211-P-15000',
        symbol: 'BTC',
        iv_last_price: 1.10580446,
        iv_bid_one: 0.96172335,
        iv_mark_price: 0,
        delta: 0,
        gamma: 0,
        theta: 0,
        vega: 0,
        bid_one: 57.98,
        last_price: 108.61,
        mark_price: 0,
        trade_partition: 'USDT',
        contract_type: 'next_week',
        option_right_type: 'P'
      },
      ts: 1606824003145
    })
    assert.deepStrictEqual(pick(unpriced, ['bestBidPrice', 'bestBidIV', 'markPrice', 'markIV', 'delta', 'gamma', 'vega', 'theta']), {
      bestBidPrice: 57.98,
      bestBidIV: 0.96172335,
      markPrice: undefined,
      markIV: undefined,
      delta: undefined,
      gamma: undefined,
      vega: undefined,
      theta: undefined
    })

    // Recorded BTC-USDT-210305-C-34000 (2021-03-05 07:59, expiry): deep in-the-money call priced with delta 1.
    const priced = mapOne(htx, {
      ch: 'market.BTC-USDT-210305-C-34000.option_market_index',
      generated: true,
      data: {
        contract_code: 'BTC-USDT-210305-C-34000',
        symbol: 'BTC',
        iv_last_price: 0,
        iv_ask_one: 0,
        iv_bid_one: 0,
        iv_mark_price: 5,
        delta: 1,
        gamma: 0,
        theta: 0,
        vega: 0,
        ask_one: 13280.33,
        bid_one: 10010.01,
        last_price: 12715.54,
        mark_price: 13327.953333333333,
        trade_partition: 'USDT',
        contract_type: 'this_week',
        option_right_type: 'C'
      },
      ts: 1614931141216
    })
    assert.deepStrictEqual(pick(priced, ['bestBidIV', 'markPrice', 'markIV', 'delta', 'gamma', 'vega', 'theta']), {
      bestBidIV: undefined,
      markPrice: 13327.953333333333,
      markIV: 5,
      delta: 1,
      gamma: 0,
      vega: 0,
      theta: 0
    })
  })

  test('OKX V3 options keep greeks sent next to mark_price "∞"', () => {
    // Recorded BTC-USD-200724-9500-P (2020-07-24 07:00, expiry day).
    const okxV3 = mapOne(
      normalizeOptionsSummary('okex-options', new Date('2020-07-24T07:00:01.200Z')),
      {
        table: 'option/summary',
        data: [
          {
            instrument_id: 'BTC-USD-200724-9500-P',
            underlying: 'BTC-USD',
            best_ask: '0.005',
            best_bid: '0.002',
            best_ask_size: '305',
            best_bid_size: '305',
            delta: '-0.6381701055',
            gamma: '73.4708300371',
            bid_vol: '0.1563',
            ask_vol: '0.9375',
            mark_vol: '0.483',
            last: '0.002',
            mark_price: '∞',
            theta: '-0.0009697608',
            vega: '0.0000401567',
            open_interest: '1645',
            timestamp: '2020-07-24T07:00:00.646Z'
          }
        ]
      },
      new Date('2020-07-24T07:00:01.200Z')
    )
    assert.deepStrictEqual(pick(okxV3, ['markPrice', 'delta', 'gamma', 'vega', 'theta']), {
      markPrice: undefined,
      delta: -0.6381701055,
      gamma: 73.4708300371,
      vega: 0.0000401567,
      theta: -0.0009697608
    })
  })

  test('L2: an empty snapshot is a snapshot and an update with an invalid time is not dropped', () => {
    // Recorded Bitfinex ALKN:USD empty book snapshot after subscription.
    const bitfinex = mapOne(normalizeBookChanges('bitfinex', localTimestamp), [169645, [], 507, 1795996801883, 'book', 'ALKN:USD'])
    assert.deepStrictEqual(pick(bitfinex, ['isSnapshot', 'bids', 'asks']), { isSnapshot: true, bids: [], asks: [] })

    // Recorded Kraken V2 WBDSPV/USD empty snapshot with an epoch-0 timestamp.
    const kraken = mapOne(normalizeBookChanges('kraken', localTimestamp), {
      channel: 'book',
      type: 'snapshot',
      data: [{ symbol: 'WBDSPV/USD', bids: [], asks: [], timestamp: '1970-01-01T00:00:00.000000Z' }]
    })
    assert.deepStrictEqual(pick(kraken, ['isSnapshot', 'timestamp']), { isSnapshot: true, timestamp: localTimestamp })

    // Synthetic Coinbase l2update with time 0001-01-01 right after the snapshot.
    const coinbase = normalizeBookChanges('coinbase', localTimestamp)
    mapOne(coinbase, { type: 'snapshot', product_id: 'BTC-EUR', bids: [['9000', '1']], asks: [['9010', '2']] })
    const updateLocalTimestamp = new Date('2026-11-30T00:00:00.100Z')
    const update = mapOne(
      coinbase,
      { type: 'l2update', product_id: 'BTC-EUR', time: '0001-01-01T00:00:00.000000Z', changes: [['buy', '9000', '0']] },
      updateLocalTimestamp
    )
    assert.deepStrictEqual(pick(update, ['timestamp', 'bids']), { timestamp: updateLocalTimestamp, bids: [{ price: 9000, amount: 0 }] })
  })
})
