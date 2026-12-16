import { describe, test } from 'node:test'
import { normalizeBookChanges, normalizeBookTickers, normalizeDerivativeTickers, normalizeOptionsSummary } from '../dist/index.js'
import { assert } from './assertions.ts'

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
    assert.strictEqual(mapOne(kucoin, markIndex(1795996801000)).openInterest, 125)
    mapOne(kucoin, contractDetails('0'))
    assert.strictEqual(mapOne(kucoin, markIndex(1795996802000)).openInterest, 0)
  })

  test('Bybit partial updates keep valid prices and accept zero open interest and funding', () => {
    const bybit = normalizeDerivativeTickers('bybit', localTimestamp)
    const update = (fields: object) =>
      mapOne(bybit, { topic: 'tickers.BTCUSDT', ts: +localTimestamp, data: { symbol: 'BTCUSDT', ...fields } })

    update({ lastPrice: '99', indexPrice: '98', markPrice: '97', openInterest: '42', fundingRate: '-0.0001' })
    assert.strictEqual(update({ lastPrice: '0', indexPrice: '-1', markPrice: null, openInterest: '-1', fundingRate: ' ' }), undefined)
    assert.strictEqual(
      update({ lastPrice: 'NaN', indexPrice: 'Infinity', markPrice: '0', openInterest: '', fundingRate: false }),
      undefined
    )
    const ticker = update({ openInterest: '0', fundingRate: 0 })
    assert.deepStrictEqual(pick(ticker, ['lastPrice', 'indexPrice', 'markPrice', 'openInterest', 'fundingRate']), {
      lastPrice: 99,
      indexPrice: 98,
      markPrice: 97,
      openInterest: 0,
      fundingRate: 0
    })
  })

  test('Deribit spreads keep signed prices while their underlying index stays positive', () => {
    const deribit = normalizeDerivativeTickers('deribit', localTimestamp)
    const ticker = mapOne(deribit, {
      params: {
        channel: 'ticker.BTC-FS-25DEC26_3DEC26.raw',
        data: { instrument_name: 'BTC-FS-25DEC26_3DEC26', mark_price: 0, last_price: -1, index_price: 0, timestamp: +localTimestamp }
      }
    })
    assert.deepStrictEqual(pick(ticker, ['lastPrice', 'markPrice', 'indexPrice']), { lastPrice: -1, markPrice: 0, indexPrice: undefined })
  })

  test('Deribit applies signed prices only to combinations when symbols share a mapper', () => {
    const deribit = normalizeDerivativeTickers('deribit', localTimestamp)
    const update = (symbol: string, mark: number) =>
      mapOne(deribit, {
        params: {
          channel: `ticker.${symbol}.raw`,
          data: { instrument_name: symbol, mark_price: mark, combo_state: 'active', index_price: 70, timestamp: +localTimestamp }
        }
      })

    // Recorded combo mark, followed by a synthetic negative price for a regular future.
    const combo = update('SOL_USDC-RRITM-26MAR27-64_76', -12.1675)
    assert.strictEqual(combo.markPrice, -12.1675)
    assert.strictEqual(update('SOL_USDC-26MAR27', -1).markPrice, undefined)
    assert.strictEqual(update('SOL_USDC-RRITM-26MAR27-64_76', 0).markPrice, 0)
    assert.strictEqual(combo.markPrice, -12.1675)
  })

  test('OKX accepts zero open interest and uses the update time even when the value repeats', () => {
    const okx = normalizeDerivativeTickers('okex-futures', localTimestamp)
    const instId = 'BTC-USD-261225'
    const update = (oi: string, ts: string) =>
      mapOne(okx, { arg: { channel: 'open-interest', instId }, data: [{ instId, instType: 'FUTURES', oi, ts }] })

    update('42', '1795996800000')
    assert.strictEqual(update('0', '1795996801000').openInterest, 0)
    mapOne(okx, { arg: { channel: 'index-tickers', instId: 'BTC-USD' }, data: [{ instId: 'BTC-USD', idxPx: '90000' }] })
    const ticker = update('0', '1795996802000')
    assert.strictEqual(ticker.indexPrice, 90000)
    assert.strictEqual(ticker.timestamp.valueOf(), 1795996802000)
  })

  test('Bitget skips funding for contracts without a settlement time', () => {
    const mapper = normalizeDerivativeTickers('bitget-futures', new Date('2026-04-27'))
    const update = (nextFundingTime: string) =>
      mapOne(mapper, {
        action: 'snapshot',
        arg: { channel: 'ticker' },
        data: [{ symbol: 'BTCUSDM26', ts: '1777291200000', markPrice: '77979.2', fundingRate: '0', nextFundingTime }]
      })

    // Recorded BTCUSDM26 (2026-04-27) uses "0". A blank time must not introduce a settlement either.
    const first = update('0')
    assert.strictEqual(first.fundingTimestamp, undefined)
    assert.strictEqual(first.fundingRate, undefined)
    assert.strictEqual(update(''), undefined)
  })

  test('Crypto.com derives the next funding hour only from a valid event time', () => {
    const mapper = normalizeDerivativeTickers('crypto-com', localTimestamp)
    const update = (t: number) => mapOne(mapper, { result: { channel: 'funding', instrument_name: 'BTCUSD-PERP', data: [{ t, v: '0' }] } })

    // Synthetic edge case. Adding an hour to zero would create a settlement in 1970.
    const first = update(0)
    assert.strictEqual(first.fundingRate, 0)
    assert.strictEqual(first.fundingTimestamp, undefined)
    const next = update(Date.parse('2026-11-30T23:59:59Z'))
    assert.strictEqual(next.timestamp.toISOString(), '2026-11-30T23:59:59.000Z')
    assert.strictEqual(next.fundingTimestamp.toISOString(), '2026-12-01T00:00:00.000Z')
  })

  test('MEXC falls back to receipt time on the first ticker and preserves later exchange times', () => {
    const mapper = normalizeDerivativeTickers('mexc-futures', localTimestamp)
    const symbol = 'BTC_USDT'
    const tick = (indexPrice: string, timestamp?: string) =>
      mapOne(mapper, { channel: 'push.ticker', symbol, tickerDetail: { indexPrice, timestamp } }, new Date(+localTimestamp + 3000))

    const first = mapOne(mapper, { channel: 'push.ticker', symbol, tickerDetail: { indexPrice: '99' } })
    assert.deepStrictEqual(first.timestamp, localTimestamp)
    assert.strictEqual(tick('100', '1795996801000').timestamp.valueOf(), 1795996801000)
    assert.strictEqual(tick('101').timestamp.valueOf(), 1795996801000)
    assert.strictEqual(tick('102', '1795996802000').timestamp.valueOf(), 1795996802000)
  })

  test('Delta India option greeks normalize negative zero to zero', () => {
    // Recorded P-ETH-1430-081226 (2026-12-08 12:00 UTC).
    const row = mapOne(normalizeOptionsSummary('delta-india', localTimestamp), {
      type: 'ticker',
      ts: 1796731198192987,
      d: [
        {
          s: 'P-ETH-1430-081226',
          m: '0.01',
          oi: ['183688', '2189117.7900'],
          q: ['0.01', '1355', null, null, null],
          qiv: ['5', null, '1.61704797'],
          ohlc: [19.4, 27.7, 0.01, 0.01],
          g: ['0.00000000', '0.00000000', '-0.00000000', '-0.00000000', '0.00000000']
        }
      ]
    })
    assert.strictEqual(row.rho, 0)
    assert.strictEqual(row.theta, 0)
  })

  test('invalid event and funding dates do not overwrite ticker state or trigger a row', () => {
    const okx = normalizeDerivativeTickers('okex-swap', localTimestamp)
    const instId = 'BTC-USDT-SWAP'
    const update = (ts: string, fundingTime: string, fundingRate: string) =>
      mapOne(okx, { arg: { channel: 'funding-rate', instId }, data: [{ instId, ts, fundingTime, fundingRate }] })

    const first = update('0', 'invalid', '0.0001')
    assert.strictEqual(first.timestamp.valueOf(), localTimestamp.valueOf())
    assert.strictEqual(first.fundingTimestamp, undefined)

    const valid = update('1795996801000', '1796025600000', '0.0001')
    assert.strictEqual(valid.timestamp.valueOf(), 1795996801000)
    assert.strictEqual(valid.fundingTimestamp.valueOf(), 1796025600000)
    for (const time of ['invalid', '0', '-1', '']) {
      assert.strictEqual(update(time, time, '0.0001'), undefined)
    }

    const next = update('invalid', '0', '0')
    assert.strictEqual(next.fundingRate, 0)
    assert.strictEqual(next.timestamp.valueOf(), 1795996801000)
    assert.strictEqual(next.fundingTimestamp.valueOf(), 1796025600000)
  })

  const bookTickerCases = [
    {
      name: 'AscendEX keeps the bid when the ask is 999999999 with zero size',
      exchange: 'ascendex',
      message: { m: 'bbo', symbol: 'LOOKS/USDT', data: { ts: 1781524860992, bid: ['0.00016', '58234.76'], ask: ['999999999', '0'] } },
      expected: { bidPrice: 0.00016, bidAmount: 58234.76, askPrice: undefined, askAmount: undefined }
    },
    {
      name: 'Binance DEX keeps the ticker when both sides are empty',
      exchange: 'binance-dex',
      message: {
        stream: 'ticker',
        data: { s: 'ONT-33D_BUSD-BD1', E: 1663243320, b: '0.00000000', B: '0.00000000', a: '0.00000000', A: '0.00000000' }
      },
      expected: { bidPrice: undefined, bidAmount: undefined, askPrice: undefined, askAmount: undefined }
    },
    {
      name: 'Delta perpetual clears the size of a zero-price bid and keeps the ask',
      exchange: 'delta',
      message: { type: 'l1_orderbook', symbol: 'BTCUSDT', best_bid: '0', bid_qty: '2', best_ask: '45825', ask_qty: '3' },
      expected: { bidPrice: undefined, bidAmount: undefined, askPrice: 45825, askAmount: 3 }
    },
    {
      name: 'Delta spread keeps a negative bid and clears a zero-size ask',
      exchange: 'delta',
      message: { type: 'l1_orderbook', symbol: 'CS-BTC-90000-92000-251226', best_bid: '-1', bid_qty: '2', best_ask: '1', ask_qty: '0' },
      expected: { bidPrice: -1, bidAmount: 2, askPrice: undefined, askAmount: undefined }
    },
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
      // Synthetic. Both sizes are omitted, so only the prices determine which sides exist.
      name: 'Deribit perpetual keeps a positive price and omits a zero price when sizes are missing',
      exchange: 'deribit',
      message: {
        params: {
          channel: 'ticker.BTC-PERPETUAL.100ms',
          data: { instrument_name: 'BTC-PERPETUAL', best_bid_price: 43000, best_ask_price: 0, timestamp: 1795996800000 }
        }
      },
      expected: { bidPrice: 43000, bidAmount: undefined, askPrice: undefined, askAmount: undefined }
    },
    {
      // Recorded on 2026-07-16. The book and quote channels also showed 100 contracts at zero.
      name: 'Deribit single option keeps a zero bid with a positive size',
      exchange: 'deribit',
      message: {
        params: {
          channel: 'ticker.SOL_USDC-31JUL26-56-P.raw',
          data: {
            instrument_name: 'SOL_USDC-31JUL26-56-P',
            best_bid_price: 0,
            best_bid_amount: 100,
            best_ask_price: 0.1,
            best_ask_amount: 100,
            timestamp: 1784201103322
          }
        }
      },
      expected: { bidPrice: 0, bidAmount: 100, askPrice: 0.1, askAmount: 100 }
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
    test(`book_ticker: ${name}`, () => {
      const bookTicker = mapOne(normalizeBookTickers(exchange, localTimestamp), message)
      assert.deepStrictEqual(pick(bookTicker, Object.keys(expected)), expected)
    })
  }

  test('legacy tickers keep prices when size is omitted and clear the side when size is invalid', () => {
    const crypto = normalizeBookTickers('crypto-com', localTimestamp)
    const okx = normalizeBookTickers('okex', new Date('2019-05-01T00:00:00Z'))
    const spot = mapOne(crypto, {
      result: { channel: 'ticker', instrument_name: 'COMP_USDT', data: [{ b: 56.63, k: 56.75, t: 1663286399975 }] }
    })
    // Synthetic zero bid size alongside a recorded price-only ask.
    const legacy = mapOne(okx, {
      table: 'spot/ticker',
      data: [
        { instrument_id: 'DASH-BTC', best_bid: '0.0208', best_bid_size: '0', best_ask: '0.0209', timestamp: '2019-04-30T22:37:26.601Z' }
      ]
    })
    assert.deepStrictEqual([spot.bidPrice, spot.bidAmount], [56.63, undefined])
    assert.deepStrictEqual(
      [legacy.bidPrice, legacy.bidAmount, legacy.askPrice, legacy.askAmount],
      [undefined, undefined, 0.0209, undefined]
    )

    const empty = mapOne(crypto, { result: { channel: 'ticker', instrument_name: 'XLM_USDC', data: [{ b: 0, k: 0, t: 1667262659971 }] } })
    assert.deepStrictEqual([empty.bidPrice, empty.askPrice], [undefined, undefined])

    const oneSided = mapOne(crypto, {
      result: {
        channel: 'ticker',
        instrument_name: 'MBL_BTC',
        data: [{ b: null, bs: '0', k: '0.00000015414', ks: '500', t: 1667320285735 }]
      }
    })
    assert.deepStrictEqual(
      [oneSided.bidPrice, oneSided.bidAmount, oneSided.askPrice, oneSided.askAmount],
      [undefined, undefined, 0.00000015414, 500]
    )

    // Synthetic sizes distinguish an omitted field from an explicitly invalid one.
    for (const bs of [null, '', '0', '-1', 'NaN']) {
      const row = mapOne(crypto, {
        result: { channel: 'ticker', instrument_name: 'COMP_USDT', data: [{ b: 56.63, bs, k: 56.75, ks: '2', t: 1663286399975 }] }
      })
      assert.deepStrictEqual([row.bidPrice, row.bidAmount, row.askPrice, row.askAmount], [undefined, undefined, 56.75, 2])
    }
  })

  test('Binance options keep the last valid open interest and accept zero for both open interest and mark price', () => {
    const mapper = normalizeOptionsSummary('binance-european-options', localTimestamp)
    // Synthetic updates exercise blank and negative values absent from the recordings.
    const s = 'BTC-261218-89000-C'
    const update = (o: string | null, mp: string) => {
      mapOne(mapper, { stream: 'btcusdt@optionOpenInterest@261218', data: [{ s, o }] })
      const row = mapOne(mapper, { stream: 'btcusdt@optionMarkPrice', data: [{ s, mp, E: localTimestamp.valueOf() }] })
      return [row.openInterest, row.markPrice]
    }

    assert.deepStrictEqual(update('42', '1'), [42, 1])
    assert.deepStrictEqual(update('', '-1'), [42, undefined])
    assert.deepStrictEqual(update(null, '1'), [42, 1])
    assert.deepStrictEqual(update('0', '0'), [0, 0])
    assert.deepStrictEqual(update('-1', '2'), [0, 2])
  })

  test('Binance options keep price and IV for an omitted size and clear both for a zero size', () => {
    // Synthetic edge case. Only the bid has an explicit size.
    const row = mapOne(normalizeOptionsSummary('binance-european-options', localTimestamp), {
      stream: 'btcusdt@optionMarkPrice',
      data: [{ s: 'BTC-261218-89000-C', E: localTimestamp.valueOf(), bo: '1', bq: '0', b: '0.3', ao: '2', a: '0.4', vo: '0.35' }]
    })
    assert.deepStrictEqual([row.bestBidPrice, row.bestBidAmount, row.bestBidIV], [undefined, undefined, undefined])
    assert.deepStrictEqual([row.bestAskPrice, row.bestAskAmount, row.bestAskIV, row.markIV], [2, undefined, 0.4, 0.35])
  })

  test('HTX options keep IV for the quoted side of a price-only feed', () => {
    // Recorded 2020-12-01 12:00:15 UTC. The exchange sent ask IV without an ask price.
    const row = mapOne(normalizeOptionsSummary('huobi-dm-options', localTimestamp), {
      ch: 'market.BTC-USDT-201204-P-20000.option_market_index',
      ts: 1606824015145,
      data: {
        contract_code: 'BTC-USDT-201204-P-20000',
        option_right_type: 'P',
        bid_one: 898.14,
        iv_bid_one: 0.81605913,
        iv_ask_one: 1.60131456
      }
    })
    assert.deepStrictEqual([row.bestBidPrice, row.bestBidAmount, row.bestBidIV, row.bestAskIV], [898.14, undefined, 0.81605913, undefined])
  })

  test('option summaries keep real zero greeks, open interest and mark price, and omit IV for missing quotes in the same message', () => {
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

    // Recorded Deribit SOL_USDC-25DEC26-30-P (2026-12-01 00:00:01): empty bid side, bid_iv still sent.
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
    // a delayed opt-summary arrived; IV from opt-summary is kept.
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
      bestAskIV: 1.50391324,
      lastPrice: undefined,
      delta: 0
    })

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
