import { describe, test } from 'node:test'
import { asNumberOrUndefined, asPositiveNumberOrUndefined, asQuoteSideOrUndefined } from '../dist/handy.js'
import {
  normalizeBookChanges,
  normalizeBookTickers,
  normalizeDerivativeTickers,
  normalizeOptionsSummary,
  OrderBook
} from '../dist/index.js'
import { assert } from './assertions.ts'

const localTimestamp = new Date('2026-11-30T00:00:00.000Z')

describe('numeric parser contracts', () => {
  test('optional numeric helpers preserve only the zero and sign behavior their names describe', () => {
    assert.strictEqual(asNumberOrUndefined(0), 0)
    assert.strictEqual(asNumberOrUndefined('0'), 0)
    assert.strictEqual(asNumberOrUndefined('-0.5'), -0.5)
    assert.strictEqual(asNumberOrUndefined(Number.NaN), undefined)
    assert.strictEqual(asNumberOrUndefined(''), undefined)
    assert.strictEqual(asNumberOrUndefined(null), undefined)

    assert.strictEqual(asPositiveNumberOrUndefined(0), undefined)
    assert.strictEqual(asPositiveNumberOrUndefined('0.00'), undefined)
    assert.strictEqual(asPositiveNumberOrUndefined(-1e-10), undefined)
    assert.strictEqual(asPositiveNumberOrUndefined('-0.00000000013283064365386964'), undefined)
    assert.strictEqual(asPositiveNumberOrUndefined(''), undefined)
    assert.strictEqual(asPositiveNumberOrUndefined(null), undefined)
    assert.strictEqual(asPositiveNumberOrUndefined(Number.NaN), undefined)
    assert.strictEqual(asPositiveNumberOrUndefined('1.25'), 1.25)

    assert.deepStrictEqual(asQuoteSideOrUndefined('100.5', '2'), { price: 100.5, amount: 2 })
    assert.strictEqual(asQuoteSideOrUndefined('100.5', '0'), undefined)
    assert.strictEqual(asQuoteSideOrUndefined('100.5', '-1e-8'), undefined)
    assert.strictEqual(asQuoteSideOrUndefined('0', '10'), undefined)
    assert.deepStrictEqual(asQuoteSideOrUndefined('0', '6190', { allowNonPositivePrice: true }), { price: 0, amount: 6190 })
    assert.deepStrictEqual(asQuoteSideOrUndefined('-12.5', '10', { allowNonPositivePrice: true }), { price: -12.5, amount: 10 })
    assert.strictEqual(asQuoteSideOrUndefined('-12.5', '0', { allowNonPositivePrice: true }), undefined)
  })

  test('derivative tickers do not fabricate zero from null or placeholder zero lastPrice', () => {
    const htxMapper = normalizeDerivativeTickers('huobi-dm-linear-swap', localTimestamp)
    const [htx] = [
      ...htxMapper.map(
        {
          op: 'notify',
          topic: 'public.BTC-USDT.funding_rate',
          ts: 1795996800156,
          data: [{ contract_code: 'BTC-USDT', funding_rate: '0.0001', estimated_rate: null, settlement_time: '1796025600000' }]
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(htx.fundingRate, 0.0001)
    assert.strictEqual(htx.predictedFundingRate, undefined)

    const cfMapper = normalizeDerivativeTickers('cryptofacilities', localTimestamp)
    const [cf] = [
      ...cfMapper.map(
        {
          feed: 'ticker',
          product_id: 'PF_EURUSD',
          time: 1795996800005,
          last: 0,
          openInterest: 5126,
          index: 1.0933,
          markPrice: 1.0922,
          funding_rate: -0.00005,
          funding_rate_prediction: -0.00011,
          relative_funding_rate: -0.00005,
          relative_funding_rate_prediction: -0.00011,
          next_funding_rate_time: 1796000400000
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(cf.lastPrice, undefined)
    assert.strictEqual(cf.openInterest, 5126)

    // KuCoin Futures contractDetails cache must accept an update to openInterest: "0" instead of staying frozen on the old value.
    const kucoinDerivMapper = normalizeDerivativeTickers('kucoin-futures', localTimestamp)
    ;[
      ...kucoinDerivMapper.map(
        {
          subject: 'contractDetails',
          topic: '/contract/instrument:XBTUSDTM',
          data: { symbol: 'XBTUSDTM', openInterest: '125' }
        },
        localTimestamp
      )!
    ]
    const [kucoinOiNonZero] = [
      ...kucoinDerivMapper.map(
        {
          subject: 'mark.index.price',
          topic: '/contract/instrument:XBTUSDTM',
          data: { granularity: 1000, indexPrice: 90000, markPrice: 90001, timestamp: 1795996801000 }
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(kucoinOiNonZero.openInterest, 125)
    ;[
      ...kucoinDerivMapper.map(
        {
          subject: 'contractDetails',
          topic: '/contract/instrument:XBTUSDTM',
          data: { symbol: 'XBTUSDTM', openInterest: '0' }
        },
        localTimestamp
      )!
    ]
    const [kucoinOiZero] = [
      ...kucoinDerivMapper.map(
        {
          subject: 'mark.index.price',
          topic: '/contract/instrument:XBTUSDTM',
          data: { granularity: 1000, indexPrice: 90000, markPrice: 90002, timestamp: 1795996802000 }
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(kucoinOiZero.openInterest, 0)
  })

  test('book_ticker mappers treat each quote side as a unit and preserve zero spread prices', () => {
    const [polyEmpty] = [
      ...normalizeBookTickers('polymarket', localTimestamp).map(
        { event_type: 'best_bid_ask', asset_id: '123', best_bid: '0', best_ask: '1', timestamp: '1795996800000' },
        localTimestamp
      )!
    ]
    assert.strictEqual(polyEmpty.bidPrice, undefined)
    assert.strictEqual(polyEmpty.askPrice, undefined)

    const [polyLive] = [
      ...normalizeBookTickers('polymarket', localTimestamp).map(
        { event_type: 'best_bid_ask', asset_id: '123', best_bid: '0.42', best_ask: '0.45', timestamp: '1795996800000' },
        localTimestamp
      )!
    ]
    assert.strictEqual(polyLive.bidPrice, 0.42)
    assert.strictEqual(polyLive.askPrice, 0.45)

    const [aster] = [
      ...normalizeBookTickers('aster', localTimestamp).map(
        { data: { s: 'EVAAUSDT', b: '7.83401', B: '41', a: '0.000000', A: '0.0', E: 1795996801689 } },
        localTimestamp
      )!
    ]
    assert.strictEqual(aster.bidPrice, 7.83401)
    assert.strictEqual(aster.bidAmount, 41)
    assert.strictEqual(aster.askPrice, undefined)
    assert.strictEqual(aster.askAmount, undefined)

    const [kucoin] = [
      ...normalizeBookTickers('kucoin-futures', localTimestamp).map(
        {
          topic: '/contractMarket/tickerV2:SHEINHKDUSDTM',
          data: { bestBidPrice: '0', bestBidSize: 0, bestAskPrice: '35.49', bestAskSize: 10, ts: 1795996808092000000 }
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(kucoin.bidPrice, undefined)
    assert.strictEqual(kucoin.bidAmount, undefined)
    assert.strictEqual(kucoin.askPrice, 35.49)
    assert.strictEqual(kucoin.askAmount, 10)

    const [bitfinex] = [
      ...normalizeBookTickers('bitfinex', localTimestamp).map(
        [1, [1, 0, 1, 0, 0, 0, 1, 0, 1, 1], 1, 1795996800168, 'ticker', 'ALKN:USD'],
        localTimestamp
      )!
    ]
    assert.strictEqual(bitfinex.bidPrice, undefined)
    assert.strictEqual(bitfinex.bidAmount, undefined)
    assert.strictEqual(bitfinex.askPrice, undefined)
    assert.strictEqual(bitfinex.askAmount, undefined)

    const [kraken] = [
      ...normalizeBookTickers('kraken', localTimestamp).map(
        {
          channel: 'ticker',
          type: 'snapshot',
          data: [
            { symbol: 'ABBVx/USD', bid: 293.44269, bid_qty: 0, ask: 296.66851, ask_qty: 0.013631, timestamp: '2026-11-27T22:00:30.604426Z' }
          ]
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(kraken.bidPrice, undefined)
    assert.strictEqual(kraken.bidAmount, undefined)
    assert.strictEqual(kraken.askPrice, 296.66851)
    assert.strictEqual(kraken.askAmount, 0.013631)

    // Recorded Binance Spot frame (REU, 2026-12-01 00:00): empty ask encoded as "0.00000000" / "0.00000000".
    const [binance] = [
      ...normalizeBookTickers('binance', localTimestamp).map(
        {
          stream: 'reu@bookTicker',
          data: { u: 41218382, s: 'REU', b: '0.21950000', B: '175.80000000', a: '0.00000000', A: '0.00000000' }
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(binance.bidPrice, 0.2195)
    assert.strictEqual(binance.bidAmount, 175.8)
    assert.strictEqual(binance.askPrice, undefined)
    assert.strictEqual(binance.askAmount, undefined)

    // Recorded KuCoin Spot frame (MUX-USDT, 2026-12-01 12:00): empty ask encoded as "0" / "0".
    const [kucoinSpot] = [
      ...normalizeBookTickers('kucoin', localTimestamp).map(
        {
          type: 'message',
          topic: '/market/ticker:MUX-USDT',
          data: { bestAsk: '0', bestAskSize: '0', bestBid: '349.21', bestBidSize: '0.032', time: 1796126299380 }
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(kucoinSpot.bidPrice, 349.21)
    assert.strictEqual(kucoinSpot.bidAmount, 0.032)
    assert.strictEqual(kucoinSpot.askPrice, undefined)
    assert.strictEqual(kucoinSpot.askAmount, undefined)

    // Recorded Gate.io Spot frame (ETH_RLUSD, 2026-12-01 03:00): empty ask encoded as "" / "" (Number('') would fabricate 0).
    const [gateSpot] = [
      ...normalizeBookTickers('gate-io', localTimestamp).map(
        {
          channel: 'spot.book_ticker',
          result: { t: 1796094008773, u: 126762651, s: 'ETH_RLUSD', b: '1688.8', B: '2.9595', a: '', A: '' }
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(gateSpot.bidPrice, 1688.8)
    assert.strictEqual(gateSpot.bidAmount, 2.9595)
    assert.strictEqual(gateSpot.askPrice, undefined)
    assert.strictEqual(gateSpot.askAmount, undefined)

    const [deribitSpread] = [
      ...normalizeBookTickers('deribit', localTimestamp).map(
        {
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
        localTimestamp
      )!
    ]
    assert.strictEqual(deribitSpread.bidPrice, 0)
    assert.strictEqual(deribitSpread.bidAmount, 6190)
    assert.strictEqual(deribitSpread.askPrice, undefined)
    assert.strictEqual(deribitSpread.askAmount, undefined)
  })

  test('option summaries preserve real zero openInterest and greeks and gate side IV on quote presence', () => {
    const [bybit] = [
      ...normalizeOptionsSummary('bybit-options', localTimestamp).map(
        {
          topic: 'tickers.BTC-29JAN27-104000-P-USDT',
          ts: 1795996800085,
          data: {
            symbol: 'BTC-29JAN27-104000-P-USDT',
            bidPrice: '0',
            bidSize: '0',
            bidIv: '0.5',
            askPrice: '44000',
            askSize: '1',
            askIv: '0.6',
            lastPrice: '0',
            openInterest: '0',
            markPrice: '0',
            markPriceIv: '0.55',
            delta: '0',
            gamma: '0',
            vega: '0',
            theta: '0',
            underlyingPrice: '60000'
          }
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(bybit.openInterest, 0)
    assert.strictEqual(bybit.markPrice, 0)
    assert.strictEqual(bybit.delta, 0)
    assert.strictEqual(bybit.gamma, 0)
    assert.strictEqual(bybit.vega, 0)
    assert.strictEqual(bybit.theta, 0)
    assert.strictEqual(bybit.bestBidPrice, undefined)
    assert.strictEqual(bybit.bestBidIV, undefined)
    assert.strictEqual(bybit.bestAskIV, 0.6)

    // Synthetic edge-case check for Binance V2: zero markPrice/greeks preserved, unmatched quote side omitted, -1 IV dropped.
    const [binanceOpt] = [
      ...normalizeOptionsSummary('binance-european-options', localTimestamp).map(
        {
          stream: 'XAG@optionMarkPrice',
          data: [
            {
              e: 'markPrice',
              E: 1795996801083,
              s: 'XAG-261204-40-C',
              mp: '0',
              vo: '0.45',
              d: '0.0',
              g: '0.0',
              v: '0.0',
              t: '0.0',
              i: '44.38',
              bo: '1.5',
              bq: '0',
              b: '0.5',
              ao: '2.0',
              aq: '5',
              a: '-1'
            }
          ]
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(binanceOpt.markPrice, 0)
    assert.strictEqual(binanceOpt.delta, 0)
    assert.strictEqual(binanceOpt.gamma, 0)
    assert.strictEqual(binanceOpt.vega, 0)
    assert.strictEqual(binanceOpt.theta, 0)
    assert.strictEqual(binanceOpt.bestBidPrice, undefined)
    assert.strictEqual(binanceOpt.bestBidAmount, undefined)
    assert.strictEqual(binanceOpt.bestBidIV, undefined)
    assert.strictEqual(binanceOpt.bestAskPrice, 2)
    assert.strictEqual(binanceOpt.bestAskAmount, 5)
    assert.strictEqual(binanceOpt.bestAskIV, undefined)

    // Recorded OKX cross-channel race (ETH-USD_UM-261204-2500-C, 2026-11-30 00:00):
    // ask withdrawal on tickers (ts 1.967s) arrives before delayed opt-summary (ts 1.533s, askVol 1.50391324).
    // opt-summary IV must not be erased by the async tickers channel.
    // The open-interest (36 -> 0) and mark-price (0.05 -> 0) cache updates below are synthetic contract checks.
    const okxMapper = normalizeOptionsSummary('okex-options', localTimestamp)
    ;[
      ...okxMapper.map(
        { arg: { channel: 'open-interest', instId: 'ETH-USD_UM-261204-2500-C' }, data: [{ instId: 'ETH-USD_UM-261204-2500-C', oi: '36' }] },
        localTimestamp
      )!
    ]
    ;[
      ...okxMapper.map(
        { arg: { channel: 'open-interest', instId: 'ETH-USD_UM-261204-2500-C' }, data: [{ instId: 'ETH-USD_UM-261204-2500-C', oi: '0' }] },
        localTimestamp
      )!
    ]
    ;[
      ...okxMapper.map(
        {
          arg: { channel: 'mark-price', instId: 'ETH-USD_UM-261204-2500-C' },
          data: [{ instId: 'ETH-USD_UM-261204-2500-C', markPx: '0.05' }]
        },
        localTimestamp
      )!
    ]
    ;[
      ...okxMapper.map(
        { arg: { channel: 'mark-price', instId: 'ETH-USD_UM-261204-2500-C' }, data: [{ instId: 'ETH-USD_UM-261204-2500-C', markPx: '0' }] },
        localTimestamp
      )!
    ]
    ;[
      ...okxMapper.map(
        {
          arg: { channel: 'tickers', instId: 'ETH-USD_UM-261204-2500-C' },
          data: [{ instId: 'ETH-USD_UM-261204-2500-C', bidPx: '0.02', bidSz: '10', askPx: '', askSz: '0', last: '0', ts: '1795996801967' }]
        },
        localTimestamp
      )!
    ]
    const [okxRace] = [
      ...okxMapper.map(
        {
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
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(okxRace.openInterest, 0)
    assert.strictEqual(okxRace.markPrice, 0)
    assert.strictEqual(okxRace.lastPrice, undefined)
    assert.strictEqual(okxRace.bestBidPrice, 0.02)
    assert.strictEqual(okxRace.bestBidAmount, 10)
    assert.strictEqual(okxRace.bestBidIV, 0.74)
    assert.strictEqual(okxRace.bestAskPrice, undefined)
    assert.strictEqual(okxRace.bestAskAmount, undefined)
    assert.strictEqual(okxRace.bestAskIV, 1.50391324)

    const [deribitOpt] = [
      ...normalizeOptionsSummary('deribit', localTimestamp).map(
        {
          params: {
            channel: 'ticker.TRX_USDC-11DEC26-0d24-P.100ms',
            data: {
              instrument_name: 'TRX_USDC-11DEC26-0d24-P',
              best_bid_price: 0,
              best_bid_amount: 0,
              bid_iv: 49.69,
              best_ask_price: 0.002,
              best_ask_amount: 100,
              ask_iv: 55.2,
              last_price: 0,
              open_interest: 0,
              mark_price: 0.001,
              mark_iv: 52.1,
              greeks: { delta: 0, gamma: 0, vega: 0, theta: 0, rho: 0 },
              underlying_price: 0.25,
              underlying_index: 'SYN.TRX_USDC-11DEC26',
              timestamp: 1795996800000
            }
          }
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(deribitOpt.bestBidPrice, undefined)
    assert.strictEqual(deribitOpt.bestBidAmount, undefined)
    assert.strictEqual(deribitOpt.bestBidIV, undefined)
    assert.strictEqual(deribitOpt.bestAskIV, 55.2)

    // Recorded Huobi DM Options (2020-12-01 BTC-USDT-201211-P-15000 vs 2021-03-05 BTC-USDT-210305-C-34000):
    // when mark_price is 0 (uncomputed pricing model), zero greeks are placeholders -> undefined;
    // when mark_price > 0 (computed deep ITM model), genuine zero greeks are preserved.
    const huobiOptMapper = normalizeOptionsSummary('huobi-dm-options', new Date('2020-12-01T12:00:00.000Z'))
    const [huobiUncomputed] = [
      ...huobiOptMapper.map(
        {
          ch: 'market.BTC-USDT-201211-P-15000.option_market_index',
          ts: 1606824000000,
          data: {
            contract_code: 'BTC-USDT-201211-P-15000',
            option_right_type: 'P',
            bid_one: 57.98,
            ask_one: 0,
            iv_bid_one: 0,
            iv_ask_one: 0,
            last_price: 108.61,
            mark_price: 0,
            iv_mark_price: 0,
            delta: 0,
            gamma: 0,
            vega: 0,
            theta: 0
          }
        },
        new Date('2020-12-01T12:00:00.000Z')
      )!
    ]
    assert.strictEqual(huobiUncomputed.bestBidPrice, 57.98)
    assert.strictEqual(huobiUncomputed.markPrice, undefined)
    assert.strictEqual(huobiUncomputed.delta, undefined)
    assert.strictEqual(huobiUncomputed.gamma, undefined)
    assert.strictEqual(huobiUncomputed.vega, undefined)
    assert.strictEqual(huobiUncomputed.theta, undefined)

    const [huobiComputed] = [
      ...huobiOptMapper.map(
        {
          ch: 'market.BTC-USDT-210305-C-34000.option_market_index',
          ts: 1614931140000,
          data: {
            contract_code: 'BTC-USDT-210305-C-34000',
            option_right_type: 'C',
            bid_one: 13500,
            ask_one: 14500,
            iv_bid_one: 0,
            iv_ask_one: 0,
            last_price: 14000,
            mark_price: 14125.5,
            iv_mark_price: 0.9,
            delta: 1,
            gamma: 0,
            vega: 0,
            theta: 0
          }
        },
        new Date('2021-03-05T07:59:00.000Z')
      )!
    ]
    assert.strictEqual(huobiComputed.markPrice, 14125.5)
    assert.strictEqual(huobiComputed.delta, 1)
    assert.strictEqual(huobiComputed.gamma, 0)
    assert.strictEqual(huobiComputed.vega, 0)
    assert.strictEqual(huobiComputed.theta, 0)

    // Recorded 2021-03-05 07:59 (expiry minute): an out-of-the-money put priced at 0 with mark IV 5.
    const [huobiPricedAtZero] = [
      ...huobiOptMapper.map(
        {
          ch: 'market.BTC-USDT-210305-P-34000.option_market_index',
          generated: true,
          data: {
            contract_code: 'BTC-USDT-210305-P-34000',
            symbol: 'BTC',
            iv_last_price: 5,
            iv_ask_one: 5,
            iv_bid_one: 5,
            iv_mark_price: 5,
            delta: 0,
            gamma: 0,
            theta: 0,
            vega: 0,
            ask_one: 0.02,
            bid_one: 0.01,
            last_price: 0.02,
            mark_price: 0,
            trade_partition: 'USDT',
            contract_type: 'this_week',
            option_right_type: 'P'
          },
          ts: 1614931141216
        },
        new Date('2021-03-05T07:59:01.2375366Z')
      )!
    ]
    assert.strictEqual(huobiPricedAtZero.markPrice, 0)
    assert.strictEqual(huobiPricedAtZero.markIV, 5)
    assert.strictEqual(huobiPricedAtZero.delta, 0)
    assert.strictEqual(huobiPricedAtZero.vega, 0)

    // Recorded OKX V3 2020-07-24 07:00 (expiry day): greeks sent next to mark_price "∞" are kept as sent.
    const [okxV3Unpriced] = [
      ...normalizeOptionsSummary('okex-options', new Date('2020-07-24T07:00:01.2000356Z')).map(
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
              change_rate: '-0.75',
              delta: '-0.6381701055',
              gamma: '73.4708300371',
              high_24h: '0.008',
              highest_buy: '4611686018427388',
              realized_vol: '0',
              bid_vol: '0.1563',
              ask_vol: '0.9375',
              mark_vol: '0.483',
              last: '0.002',
              leverage: '0',
              low_24h: '0.0005',
              lowest_sell: '4611686018427388',
              mark_price: '∞',
              theta: '-0.0009697608',
              vega: '0.0000401567',
              volume_24h: '928',
              open_interest: '1645',
              estimated_price: '9482.958',
              timestamp: '2020-07-24T07:00:00.646Z'
            }
          ]
        },
        new Date('2020-07-24T07:00:01.2000356Z')
      )!
    ]
    assert.strictEqual(okxV3Unpriced.markPrice, undefined)
    assert.strictEqual(okxV3Unpriced.delta, -0.6381701055)
    assert.strictEqual(okxV3Unpriced.gamma, 73.4708300371)
    assert.strictEqual(okxV3Unpriced.vega, 0.0000401567)
    assert.strictEqual(okxV3Unpriced.theta, -0.0009697608)
  })

  test('empty L2 snapshots and invalid-timestamp L2 updates keep OrderBook consistent', () => {
    const [bfxSnap] = [
      ...normalizeBookChanges('bitfinex', localTimestamp).map([169645, [], 507, 1795996801883, 'book', 'ALKN:USD'], localTimestamp)!
    ]
    assert.strictEqual(bfxSnap.isSnapshot, true)
    assert.deepStrictEqual(bfxSnap.bids, [])
    assert.deepStrictEqual(bfxSnap.asks, [])

    // Kraken V2 epoch-0 book messages use localTimestamp so OrderBook never misses a reset or level deletion.
    const krakenBookMapper = normalizeBookChanges('kraken', localTimestamp)
    const [krakenSnap] = [
      ...krakenBookMapper.map(
        {
          channel: 'book',
          type: 'snapshot',
          data: [{ symbol: 'WBDSPV/USD', bids: [], asks: [], timestamp: '1970-01-01T00:00:00.000000Z' }]
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(krakenSnap.isSnapshot, true)
    assert.strictEqual(krakenSnap.timestamp, localTimestamp)
    assert.deepStrictEqual(krakenSnap.bids, [])
    assert.deepStrictEqual(krakenSnap.asks, [])

    const krakenOrderBook = new OrderBook()
    krakenOrderBook.update({
      type: 'book_change',
      exchange: 'kraken',
      symbol: 'WBDSPV/USD',
      isSnapshot: true,
      bids: [{ price: 10, amount: 5 }],
      asks: [],
      timestamp: localTimestamp,
      localTimestamp
    })
    krakenOrderBook.update(krakenSnap)
    assert.strictEqual(krakenOrderBook.bestBid(), undefined)
    const [krakenDelta] = [
      ...krakenBookMapper.map(
        {
          channel: 'book',
          type: 'update',
          data: [{ symbol: 'WBDSPV/USD', bids: [{ price: 11, qty: 2 }], asks: [], timestamp: '2026-12-01T00:00:01.000000Z' }]
        },
        localTimestamp
      )!
    ]
    krakenOrderBook.update(krakenDelta)
    assert.deepStrictEqual(krakenOrderBook.bestBid(), { price: 11, amount: 2 })

    // Synthetic check: an epoch-0 L2 update removing the best bid must still apply via localTimestamp.
    const [krakenEpochDelete] = [
      ...krakenBookMapper.map(
        {
          channel: 'book',
          type: 'update',
          data: [{ symbol: 'WBDSPV/USD', bids: [{ price: 11, qty: 0 }], asks: [], timestamp: '1970-01-01T00:00:00.000000Z' }]
        },
        localTimestamp
      )!
    ]
    assert.strictEqual(krakenEpochDelete.timestamp, localTimestamp)
    krakenOrderBook.update(krakenEpochDelete)
    assert.strictEqual(krakenOrderBook.bestBid(), undefined)

    // Coinbase L2 update with invalid 0001-01-01 timestamp right after snapshot must never be dropped.
    const coinbaseMapper = normalizeBookChanges('coinbase', localTimestamp)
    const [cbSnap] = [
      ...coinbaseMapper.map(
        {
          type: 'snapshot',
          product_id: 'BTC-EUR',
          bids: [['9000', '1']],
          asks: [['9010', '2']]
        },
        localTimestamp
      )!
    ]
    const cbUpdateLocalTs = new Date('2026-11-30T00:00:00.100Z')
    const [cbColdUpdate] = [
      ...coinbaseMapper.map(
        {
          type: 'l2update',
          product_id: 'BTC-EUR',
          time: '0001-01-01T00:00:00.000000Z',
          changes: [['buy', '9000', '0']]
        },
        cbUpdateLocalTs
      )!
    ]
    assert.strictEqual(cbColdUpdate.timestamp, cbUpdateLocalTs)
    const cbOrderBook = new OrderBook()
    cbOrderBook.update(cbSnap)
    cbOrderBook.update(cbColdUpdate)
    assert.strictEqual(cbOrderBook.bestBid(), undefined)
  })
})
