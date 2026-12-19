import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { gzipSync } from 'node:zlib'
import {
  EXCHANGES,
  compute,
  computeBookSnapshots,
  computeTradeBars,
  init,
  normalizeBookChanges,
  normalizeBookTickers,
  normalizeDerivativeTickers,
  normalizeLiquidations,
  normalizeOptionsSummary,
  normalizeTrades,
  replay,
  replayNormalized,
  type Exchange,
  type MapperFactory
} from '../dist/index.js'
import { assert } from './assertions.ts'

const range = { from: '2026-12-14T00:00:00Z', to: '2026-12-14T00:01:00Z' }
const time = (second: number) => `2026-12-14T00:00:${String(second).padStart(2, '0')}.3020500Z`
const at = (second: number) => Object.assign(new Date(time(second)), { μs: 50 })

// Without a scope the marker restarts every stream.
function marker(scope?: { channels: string[]; symbols?: string[] }[], reason?: string) {
  return { tardisType: 'disconnect', ...(reason && { reason }), ...(scope && { scope }) }
}

// Serves the messages as one slice, one second apart; `undefined` is an empty line.
async function serve(context: TestContext, messages: unknown[]) {
  const cacheDir = mkdtempSync(join(tmpdir(), 'tardis-node-disconnect-'))
  const body = gzipSync(
    messages.map((message, i) => (message === undefined ? '' : time(i) + ' ' + JSON.stringify(message))).join('\n') + '\n'
  )
  const server = createServer((_, response) => response.writeHead(200, { 'Content-Encoding': 'gzip', 'X-Slice-Size': 1 }).end(body))
  context.after(async () => {
    init()
    await server[Symbol.asyncDispose]()
    rmSync(cacheDir, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  init({ endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, cacheDir })
}

const binanceTrade = (symbol: string, id: number, price: string) => ({
  stream: `${symbol}@trade`,
  data: { e: 'trade', E: 1797206400000 + id, s: symbol.toUpperCase(), t: id, p: price, q: '1', T: 1797206400000 + id, m: false }
})
const binanceSnapshot = (symbol: string, lastUpdateId: number, price: string) => ({
  stream: `${symbol}@depthSnapshot`,
  generated: true,
  data: { lastUpdateId, bids: [[price, '1']], asks: [] }
})
const binanceDepth = (symbol: string, U: number, u: number, price: string) => ({
  stream: `${symbol}@depth@100ms`,
  data: { e: 'depthUpdate', E: 1797206400000 + u, s: symbol.toUpperCase(), U, u, b: [[price, '2']], a: [] }
})

test('raw replay yields markers only with disconnects, including undecoded lines', async (context) => {
  const gap = marker([{ channels: ['trades-all'], symbols: ['INJ-USDT-SWAP'] }], 'sequence_gap')
  const trade = { arg: { channel: 'trades-all' }, data: [{ instId: 'INJ-USDT-SWAP', px: '18.3', sz: '1' }] }
  await serve(context, [gap, undefined, undefined, trade])
  const options = { ...range, exchange: 'okex-swap' as const, filters: [] }
  for (const skipDecoding of [true, false]) {
    const encode = (value: unknown) => (skipDecoding && value !== undefined ? Buffer.from(JSON.stringify(value)) : value)
    const market = await Array.fromAsync(replay({ ...options, skipDecoding }))
    assert.deepStrictEqual(
      market.map((line) => line?.message),
      [encode(trade)]
    )
    const all = await Array.fromAsync(replay({ ...options, skipDecoding, withDisconnects: true }))
    assert.deepStrictEqual(
      all.map((line) => line?.message),
      [gap, undefined, trade].map(encode)
    )
  }
})

// Recorded messages (trimmed) from the mapper tests: what the mapper saw before a restart, and the restarted stream.
const resetCases: {
  exchange: Exchange
  date: string
  normalizer: MapperFactory<any, any>
  // Exchange-native name, as a disconnect marker carries it; none for a marker that names the whole channel.
  symbol: string | undefined
  before: any[]
  after?: any[]
}[] = [
  {
    exchange: 'binance',
    date: '2019-09-01',
    normalizer: normalizeBookChanges,
    symbol: 'gntbtc',
    before: [
      {
        stream: 'gntbtc@depth',
        data: { e: 'depthUpdate', E: 1554076807698, s: 'GNTBTC', U: 41603407, u: 41603413, b: [['0.00002246', '1215.00000000']], a: [] }
      },
      {
        stream: 'gntbtc@depth',
        data: { e: 'depthUpdate', E: 1554076808698, s: 'GNTBTC', U: 41603414, u: 41603418, b: [['0.00002248', '114.00000000']], a: [] }
      },
      {
        stream: 'gntbtc@depthSnapshot',
        generated: true,
        data: { lastUpdateId: 41603417, bids: [['0.00002248', '114.00000000']], asks: [['0.00002253', '3945.00000000']] }
      },
      {
        stream: 'gntbtc@depth',
        data: { e: 'depthUpdate', E: 1554076809699, s: 'GNTBTC', U: 41603417, u: 41603419, b: [], a: [['0.00002257', '0.00000000']] }
      }
    ]
  },
  {
    exchange: 'binance-futures',
    date: '2019-11-17',
    normalizer: normalizeBookChanges,
    symbol: 'btcusdt',
    before: [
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
          a: []
        }
      },
      { stream: 'btcusdt@depthSnapshot', generated: true, data: { lastUpdateId: 687687945, bids: [['8488.36', '1.501']], asks: [] } }
    ]
  },
  {
    exchange: 'aster',
    date: '2026-01-01',
    normalizer: normalizeBookChanges,
    symbol: 'btcusdt',
    before: [
      { stream: 'btcusdt@depthSnapshot', generated: true, data: { lastUpdateId: 100, bids: [['5.0', '1.2']], asks: [], T: 1591261236000 } },
      {
        stream: 'btcusdt@depth@0ms',
        data: { e: 'depthUpdate', E: 1591261236100, T: 1591261236099, s: 'BTCUSDT', U: 101, u: 122, pu: 100, b: [['5.1', '3']], a: [] }
      }
    ]
  },
  {
    exchange: 'aster-futures',
    date: '2026-01-01',
    normalizer: normalizeBookChanges,
    symbol: 'ethusdt',
    before: [
      { stream: 'ethusdt@depthSnapshot', generated: true, data: { lastUpdateId: 200, bids: [['10', '1']], asks: [['11', '2']] } },
      {
        stream: 'ethusdt@depth@0ms',
        data: { e: 'depthUpdate', E: 1573948821952, T: 1573948821948, s: 'ETHUSDT', U: 201, u: 201, pu: 200, b: [['10', '3']], a: [] }
      }
    ]
  },
  {
    exchange: 'backpack',
    date: '2026-10-30',
    normalizer: normalizeBookChanges,
    // Mixed-case Backpack symbol: replay must forget the state kept under this exact key.
    symbol: 'kBONK_USDC_PERP',
    before: [
      {
        stream: 'depthSnapshot.kBONK_USDC_PERP',
        generated: true,
        data: { asks: [['101', '3']], bids: [['99', '1']], lastUpdateId: '100', timestamp: 1793369773514033 }
      },
      { stream: 'depth.kBONK_USDC_PERP', data: { s: 'kBONK_USDC_PERP', U: 101, u: 101, E: 1793369773514134, a: [], b: [['99', '2']] } }
    ]
  },
  {
    exchange: 'bitstamp',
    date: '2019-09-01',
    normalizer: normalizeBookChanges,
    symbol: 'bchusd',
    before: [
      {
        data: { timestamp: '1554076800', microtimestamp: '1554076800436165', bids: [], asks: [['168.75', '2.00000000']] },
        event: 'data',
        channel: 'diff_order_book_bchusd'
      },
      {
        data: { timestamp: '1554076800', bids: [['51046.31', '0.04249473']], asks: [['168.75', '2.00000000']] },
        event: 'snapshot',
        channel: 'diff_order_book_bchusd',
        generated: true
      },
      {
        data: { timestamp: '1554076801', microtimestamp: '1554076801338397', bids: [], asks: [['169.28', '180.00000000']] },
        event: 'data',
        channel: 'diff_order_book_bchusd'
      }
    ]
  },
  {
    exchange: 'bitvavo',
    date: '2026-09-16',
    normalizer: normalizeBookChanges,
    symbol: 'BTC-EUR',
    before: [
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
      }
    ]
  },
  {
    exchange: 'bitvavo',
    date: '2026-09-16',
    normalizer: normalizeBookTickers,
    symbol: 'ETH-EUR',
    before: [{ event: 'ticker', market: 'ETH-EUR', bestBid: '100', bestBidSize: '2', bestAsk: '101', bestAskSize: '3' }],
    // Ticker payloads omit unchanged fields, so the restarted stream must not inherit the pre-gap ask.
    after: [{ event: 'ticker', market: 'ETH-EUR', bestBid: '99', bestBidSize: '4' }]
  },
  {
    exchange: 'gemini',
    date: '2026-07-24',
    normalizer: normalizeBookChanges,
    symbol: 'gusdgbp',
    before: [
      {
        e: 'depthUpdate',
        E: 1784851199088426630,
        s: 'gusdgbp',
        U: 1764550512767893,
        u: 1764550512767893,
        b: [],
        a: [['0.75196', '1325.49900000']]
      },
      {
        e: 'depthUpdate',
        E: 1784851239122227005,
        s: 'gusdgbp',
        U: 1764550512767893,
        u: 1764550512813829,
        b: [['0.75074', '5201.83440000']],
        a: [['0.75150', '5175.25940000']]
      }
    ]
  },
  {
    exchange: 'huobi',
    date: '2020-07-03',
    normalizer: normalizeBookChanges,
    symbol: 'btcusdt',
    before: [
      {
        ch: 'market.btcusdt.mbp.150',
        ts: 1593561600793,
        tick: { seqNum: 109409288160, prevSeqNum: 109409288130, asks: [[9138.6, 0.010259]], bids: [[9137.67, 4.683547]] }
      },
      {
        ch: 'market.btcusdt.mbp.150',
        ts: 1593561600901,
        tick: { seqNum: 109409288204, prevSeqNum: 109409288160, asks: [[9138.6, 0.0]], bids: [[9134.5, 0.002232]] }
      },
      {
        id: '1',
        status: 'ok',
        ts: 1593561601666,
        rep: 'market.btcusdt.mbp.150',
        data: { bids: [[9137.67, 4.683547]], asks: [[9137.68, 0.190075]], seqNum: 109409288160 }
      },
      {
        ch: 'market.btcusdt.mbp.150',
        ts: 1593561601727,
        tick: { seqNum: 109409288576, prevSeqNum: 109409288500, asks: [[9137.68, 3.691799]], bids: [[9137.67, 2.389677]] }
      }
    ]
  },
  {
    exchange: 'kucoin',
    date: '2022-08-16',
    normalizer: normalizeBookChanges,
    symbol: 'BTC-USDT',
    before: [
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
          sequenceStart: 1636276324356,
          symbol: 'BTC-USDT',
          changes: { asks: [], bids: [['12', '0.12', '1636276324356']] },
          sequenceEnd: 1636276324356
        }
      },
      {
        type: 'message',
        generated: true,
        topic: '/market/level2Snapshot:BTC-USDT',
        subject: 'trade.l2Snapshot',
        code: '200000',
        data: { time: 1660608003710, sequence: '1636276324355', bids: [['24088.6', '7.07264171']], asks: [['24088.7', '0.64205639']] }
      }
    ]
  },
  {
    exchange: 'kucoin-futures',
    date: '2026-01-01',
    normalizer: normalizeBookChanges,
    symbol: 'XBTUSDTM',
    before: [
      {
        type: 'message',
        topic: '/contractMarket/level2:XBTUSDTM',
        subject: 'level2',
        sn: 101,
        data: { sequence: 101, change: '100,buy,101', timestamp: 1767225600000 }
      },
      {
        type: 'message',
        generated: true,
        topic: '/contractMarket/level2Snapshot:XBTUSDTM',
        subject: 'level2Snapshot',
        code: '200000',
        data: { sequence: 100, symbol: 'XBTUSDTM', bids: [[100, 100]], asks: [], ts: 1767225600000000000 }
      },
      {
        type: 'message',
        topic: '/contractMarket/level2:XBTUSDTM',
        subject: 'level2',
        sn: 102,
        data: { sequence: 102, change: '100,buy,102', timestamp: 1767225600001 }
      }
    ]
  },
  {
    exchange: 'mexc',
    date: '2026-01-01',
    normalizer: normalizeBookChanges,
    symbol: 'BTCUSDT',
    before: [
      {
        channel: 'spot@public.aggre.depth.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1710000000000',
        publicAggreDepths: { asks: [], bids: [{ price: '99.9', quantity: '0.5' }], fromVersion: '101', toVersion: '101' }
      },
      {
        channel: 'spot@public.aggre.depth.snapshot.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        generated: true,
        publicAggreDepthsSnapshot: { asks: [['100.1', '1.2']], bids: [['99.8', '2.3']], lastUpdateId: 100, timestamp: 1710000000002 }
      },
      {
        channel: 'spot@public.aggre.depth.v3.api.pb@10ms@BTCUSDT',
        symbol: 'BTCUSDT',
        sendTime: '1710000000003',
        publicAggreDepths: { asks: [{ price: '100.1', quantity: '0' }], bids: [], fromVersion: '102', toVersion: '102' }
      }
    ]
  },
  {
    exchange: 'mexc-futures',
    date: '2026-11-01',
    normalizer: normalizeBookChanges,
    symbol: 'BTC_USDT',
    before: [
      { channel: 'push.depth', data: { asks: [[6859.5, 3251, 1]], bids: [], version: 96801927 }, symbol: 'BTC_USDT', ts: 1587442022003 },
      {
        channel: 'push.depth.snapshot',
        generated: true,
        data: { asks: [[6860.5, 2, 3]], bids: [[6857.5, 4, 5]], timestamp: 1587442021003, version: 96801926 },
        symbol: 'BTC_USDT'
      },
      { channel: 'push.depth', data: { asks: [], bids: [[6858.5, 7, 9]], version: 96801928 }, symbol: 'BTC_USDT', ts: 1587442023003 }
    ]
  },
  {
    exchange: 'mexc-futures',
    date: '2026-12-01',
    normalizer: normalizeBookChanges,
    symbol: 'BTC_USDT',
    before: [
      {
        symbol: 'BTC_USDT',
        channel: 'push.depth',
        ts: '1587442022003',
        depthMerge: { asks: [{ price: '6859.5', vol: '3251', count: 1 }], beginVersion: '96801927', endVersion: '96801927' }
      },
      {
        channel: 'push.depth.snapshot',
        generated: true,
        data: { asks: [[6860.5, 2, 3]], bids: [[6857.5, 4, 5]], timestamp: 1587442021003, version: 96801926 },
        symbol: 'BTC_USDT'
      },
      {
        symbol: 'BTC_USDT',
        channel: 'push.depth',
        ts: '1587442023003',
        depthMerge: { bids: [{ price: '6858.5', vol: '7', count: 9 }], beginVersion: '96801928', endVersion: '96801928' }
      }
    ]
  },
  {
    exchange: 'woo-x',
    date: '2026-07-01',
    normalizer: normalizeBookChanges,
    symbol: 'SPOT_BTC_USDT',
    before: [
      {
        topic: 'orderbookupdate@SPOT_BTC_USDT@50',
        ts: 999999,
        data: { s: 'SPOT_BTC_USDT', ts: 100, prevTs: 99, bids: [['100', '1']], asks: [] }
      },
      { topic: 'orderbook@SPOT_BTC_USDT@50', generated: true, ts: 90, data: { bids: [['99', '1']], asks: [] } },
      {
        topic: 'orderbookupdate@SPOT_BTC_USDT@50',
        ts: 999999,
        data: { s: 'SPOT_BTC_USDT', ts: 105, prevTs: 100, bids: [['101', '1']], asks: [] }
      }
    ]
  },
  {
    exchange: 'hyperliquid',
    date: '2026-12-14',
    normalizer: normalizeBookChanges,
    symbol: 'kPEPE',
    before: [
      {
        channel: 'l2',
        data: { s: { coin: 'kPEPE', time: 1797206400000, levels: [[{ px: '0.0100', sz: '5', n: 1 }], [{ px: '0.0101', sz: '7', n: 2 }]] } }
      }
    ],
    after: [
      { channel: 'l2', data: { u: { c: 'kPEPE', t: 1797206401000, l: [[{ p: '0.0099', s: '3' }], []], r: [[0], []] } } },
      {
        channel: 'l2',
        data: { s: { coin: 'kPEPE', time: 1797206402000, levels: [[{ px: '0.0099', sz: '3', n: 1 }], [{ px: '0.0101', sz: '7', n: 2 }]] } }
      }
    ]
  },
  {
    exchange: 'bybit',
    date: '2026-12-01',
    normalizer: normalizeBookTickers,
    symbol: 'BTCUSDT',
    before: [
      {
        topic: 'orderbook.1.BTCUSDT',
        type: 'snapshot',
        ts: 1797206400000,
        data: { s: 'BTCUSDT', b: [['100.1', '2']], a: [['100.2', '3']], u: 1, seq: 10 }
      }
    ],
    after: [
      { topic: 'orderbook.1.BTCUSDT', type: 'delta', ts: 1797206401000, data: { s: 'BTCUSDT', b: [['100.5', '1']], a: [], u: 2, seq: 11 } },
      {
        topic: 'orderbook.1.BTCUSDT',
        type: 'snapshot',
        ts: 1797206402000,
        data: { s: 'BTCUSDT', b: [['100.5', '1']], a: [['100.6', '4']], u: 1, seq: 12 }
      }
    ]
  },
  {
    exchange: 'delta-india',
    date: '2026-12-01',
    normalizer: normalizeBookChanges,
    symbol: 'BTCUSD',
    before: [{ type: 'ob_updates', action: 'snapshot', sy: 'BTCUSD', ts: 1797206400000000, a: [['100.5', '10']], b: [['100', '20']] }],
    after: [
      { type: 'ob_updates', action: 'update', sy: 'BTCUSD', ts: 1797206401000000, a: [], b: [['100', '0']] },
      { type: 'ob_updates', action: 'snapshot', sy: 'BTCUSD', ts: 1797206402000000, a: [['101.5', '10']], b: [['101', '20']] }
    ]
  },
  {
    exchange: 'bitflyer',
    date: '2026-12-01',
    normalizer: normalizeBookChanges,
    symbol: 'BTC_JPY',
    before: [
      {
        method: 'channelMessage',
        params: {
          channel: 'lightning_board_snapshot_BTC_JPY',
          message: { bids: [{ price: 100, size: 1 }], asks: [{ price: 101, size: 2 }] }
        }
      }
    ],
    after: [
      { method: 'channelMessage', params: { channel: 'lightning_board_BTC_JPY', message: { bids: [{ price: 100, size: 0 }], asks: [] } } },
      {
        method: 'channelMessage',
        params: {
          channel: 'lightning_board_snapshot_BTC_JPY',
          message: { bids: [{ price: 99, size: 1 }], asks: [{ price: 101, size: 2 }] }
        }
      }
    ]
  },
  {
    exchange: 'okex-swap',
    date: '2026-12-01',
    normalizer: normalizeLiquidations,
    // The channel is recorded exchange-wide, so its marker lists no symbols.
    symbol: undefined,
    before: [
      {
        arg: { channel: 'liquidation-orders', instType: 'SWAP' },
        data: [{ details: [{ bkPx: '95000', side: 'buy', sz: '2', ts: '1797206400000' }], instId: 'BTC-USDT-SWAP', instType: 'SWAP' }]
      }
    ],
    after: [
      {
        arg: { channel: 'liquidation-orders', instType: 'SWAP' },
        data: [{ details: [{ bkPx: '95000', side: 'buy', sz: '2', ts: '1797206400000' }], instId: 'BTC-USDT-SWAP', instType: 'SWAP' }]
      },
      {
        arg: { channel: 'liquidation-orders', instType: 'SWAP' },
        data: [{ details: [{ bkPx: '95100', side: 'sell', sz: '1', ts: '1797206460000' }], instId: 'BTC-USDT-SWAP', instType: 'SWAP' }]
      }
    ]
  }
]

const normalizers = [
  normalizeTrades,
  normalizeBookChanges,
  normalizeBookTickers,
  normalizeDerivativeTickers,
  normalizeOptionsSummary,
  normalizeLiquidations
]

test('every mapper with reset has a reset case', () => {
  const withReset = new Set<string>()
  for (const exchange of EXCHANGES) {
    for (const normalizer of normalizers) {
      let mapper
      try {
        mapper = normalizer(exchange, new Date(0))
      } catch {
        continue
      }
      for (const date of normalizer.getSwitchDates(exchange)) {
        if (mapper.reset !== undefined) withReset.add(mapper.constructor.name)
        mapper = normalizer(exchange, date)
      }
      if (mapper.reset !== undefined) withReset.add(mapper.constructor.name)
    }
  }
  const covered = resetCases.map(({ exchange, date, normalizer }) => normalizer(exchange, new Date(date)).constructor.name)
  assert.deepStrictEqual(new Set(covered), withReset)
})

for (const { exchange, date, normalizer, symbol, before, after = before } of resetCases) {
  const name = normalizer(exchange, new Date(date)).constructor.name
  test(`${name} reset makes a restarted ${symbol ?? 'channel'} stream map as on a fresh mapper`, () => {
    const localTimestamp = new Date(date)
    const run = (restart?: { symbols: string[] | undefined }) => {
      const mapper = normalizer(exchange, localTimestamp)
      for (const message of before) [...(mapper.map(message, localTimestamp) ?? [])]
      if (restart !== undefined) mapper.reset!(restart.symbols)
      return after.flatMap((message) => [...(mapper.map(message, localTimestamp) ?? [])])
    }

    const freshMapper = normalizer(exchange, localTimestamp)
    const expected = after.flatMap((message) => [...(freshMapper.map(message, localTimestamp) ?? [])])
    const kept = run()

    assert.ok(expected.length > 0)
    assert.notDeepStrictEqual(kept, expected, 'state kept from before the restart must change this output')
    assert.deepStrictEqual(run({ symbols: symbol === undefined ? undefined : [symbol] }), expected)
    if (symbol !== undefined) {
      assert.deepStrictEqual(run({ symbols: ['OTHER_SYMBOL'] }), kept)
    }
  })
}

test('Backpack mixed-case book accepts the fresh snapshot after its marker', async (context) => {
  const snapshot = (symbol: string, lastUpdateId: string, price: string) => ({
    stream: `depthSnapshot.${symbol}`,
    generated: true,
    data: { asks: [], bids: [[price, '1']], lastUpdateId, timestamp: 1797206400000000 }
  })
  const depth = (symbol: string, u: number, price: string) => ({
    stream: `depth.${symbol}`,
    data: { s: symbol, U: u, u, E: 1797206400000000 + u, a: [], b: [[price, '2']] }
  })
  await serve(context, [
    snapshot('kBONK_USDC_PERP', '10', '1'),
    snapshot('SOL_USDC', '10', '50'),
    marker([{ channels: ['depth', 'depthSnapshot'], symbols: ['kBONK_USDC_PERP'] }], 'sequence_gap'),
    depth('SOL_USDC', 11, '51'),
    snapshot('kBONK_USDC_PERP', '20', '2'),
    depth('kBONK_USDC_PERP', 21, '3')
  ])

  const output = await Array.fromAsync(
    replayNormalized({ ...range, exchange: 'backpack', symbols: ['kBONK_USDC_PERP', 'SOL_USDC'] }, normalizeBookChanges)
  )
  assert.deepStrictEqual(
    output.map((m) => [m.symbol, m.isSnapshot, m.bids[0].price]),
    [
      ['KBONK_USDC_PERP', true, 1],
      ['SOL_USDC', true, 50],
      ['SOL_USDC', false, 51],
      ['KBONK_USDC_PERP', true, 2],
      ['KBONK_USDC_PERP', false, 3]
    ]
  )
})

test('a marker resets only the streams it names, per channel and symbol', async (context) => {
  await serve(context, [
    binanceSnapshot('btcusdt', 10, '100'),
    binanceSnapshot('ethusdt', 10, '50'),
    binanceTrade('btcusdt', 1, '100'),
    binanceTrade('ethusdt', 2, '50'),
    marker([
      { channels: ['depth', 'depthSnapshot'], symbols: ['btcusdt'] },
      { channels: ['trade'], symbols: ['ethusdt'] }
    ]),
    binanceDepth('ethusdt', 11, 11, '51'),
    binanceSnapshot('btcusdt', 20, '105'),
    binanceTrade('btcusdt', 3, '101'),
    binanceTrade('ethusdt', 4, '51')
  ])

  const output = await Array.fromAsync(
    compute(
      replayNormalized(
        { ...range, exchange: 'binance', symbols: ['btcusdt', 'ethusdt'], withDisconnectMessages: true },
        normalizeTrades,
        normalizeBookChanges
      ),
      computeTradeBars({ kind: 'tick', interval: 2 }),
      computeBookSnapshots({ depth: 1, interval: 0 })
    )
  )

  assert.deepStrictEqual(
    output.filter((m) => m.type === 'disconnect'),
    [
      { type: 'disconnect', exchange: 'binance', localTimestamp: at(4), symbols: ['ethusdt'], dataType: 'trade' },
      { type: 'disconnect', exchange: 'binance', localTimestamp: at(4), symbols: ['btcusdt'], dataType: 'book_change' }
    ]
  )
  // BTC's bar spans the marker; ETH's restarts with it.
  assert.deepStrictEqual(
    output.filter((m) => m.type === 'trade_bar').map((m) => [m.symbol, m.trades]),
    [['BTCUSDT', 2]]
  )
  // ETH's book keeps its pre-gap level; BTC's starts again from the fresh snapshot.
  assert.deepStrictEqual(
    output.filter((m) => m.type === 'book_snapshot').map((m) => [m.symbol, m.bids[0].price]),
    [
      ['BTCUSDT', 100],
      ['ETHUSDT', 50],
      ['ETHUSDT', 51],
      ['BTCUSDT', 105]
    ]
  )
})

test('a marker for a caller-requested lower-case Binance symbol restarts its trade bars', async (context) => {
  await serve(context, [
    binanceTrade('btcusdt', 1, '100'),
    marker([{ channels: ['trade'], symbols: ['btcusdt'] }], 'connection_error'),
    binanceTrade('btcusdt', 2, '101'),
    binanceTrade('btcusdt', 3, '102')
  ])

  const output = await Array.fromAsync(
    compute(
      replayNormalized({ ...range, exchange: 'binance', symbols: ['btcusdt'], withDisconnectMessages: true }, normalizeTrades),
      computeTradeBars({ kind: 'tick', interval: 2 })
    )
  )

  assert.deepStrictEqual(
    output.filter((m) => m.type === 'disconnect'),
    [
      {
        type: 'disconnect',
        exchange: 'binance',
        localTimestamp: at(1),
        symbols: ['btcusdt'],
        dataType: 'trade',
        reason: 'connection_error'
      }
    ]
  )
  assert.deepStrictEqual(
    output.filter((m) => m.type === 'trade_bar').map((m) => [m.open, m.close]),
    [[101, 102]]
  )
})

// Woo X records spot and perpetuals together, and a perpetual's ticker reads its index price under the spot symbol.
test('a marker matches a symbol only on the channel whose filter carries it', async (context) => {
  await serve(context, [
    marker([{ channels: ['trade'], symbols: ['SPOT_BTC_USDT'] }]),
    marker([{ channels: ['indexprice'], symbols: ['SPOT_BTC_USDT'] }])
  ])

  const output = await Array.fromAsync(
    replayNormalized({ ...range, exchange: 'woo-x', symbols: ['PERP_BTC_USDT'], withDisconnectMessages: true }, normalizeDerivativeTickers)
  )
  assert.deepStrictEqual(output, [
    { type: 'disconnect', exchange: 'woo-x', localTimestamp: at(1), symbols: ['SPOT_BTC_USDT'], dataType: 'derivative_ticker' }
  ])
})

test('an empty line after a marker reports the marker time', async (context) => {
  await serve(context, [binanceTrade('btcusdt', 1, '100'), marker([{ channels: ['trade'], symbols: ['btcusdt'] }]), undefined])

  const output = await Array.fromAsync(
    replayNormalized({ ...range, exchange: 'binance', symbols: ['btcusdt'], withDisconnectMessages: true }, normalizeTrades)
  )
  assert.deepStrictEqual(
    output.filter((m) => m.type === 'disconnect'),
    [
      { type: 'disconnect', exchange: 'binance', localTimestamp: at(1), symbols: ['btcusdt'], dataType: 'trade' },
      { type: 'disconnect', exchange: 'binance', localTimestamp: at(1), symbols: undefined }
    ]
  )
})

test('a marker without a scope replays as an empty line, and one naming whole channels restarts the same streams', async (context) => {
  const options = { ...range, exchange: 'binance' as const, symbols: ['btcusdt'], withDisconnectMessages: true }
  const replayed = async (restart: unknown) => {
    await serve(context, [
      binanceSnapshot('btcusdt', 10, '100'),
      binanceTrade('btcusdt', 1, '100'),
      restart,
      binanceDepth('btcusdt', 21, 21, '106'),
      binanceSnapshot('btcusdt', 20, '105'),
      binanceTrade('btcusdt', 2, '101')
    ])
    return Array.fromAsync(replayNormalized(options, normalizeTrades, normalizeBookChanges))
  }

  const emptyLine = await replayed(undefined)
  assert.deepStrictEqual(
    emptyLine.map((m) => m.type),
    ['book_change', 'trade', 'disconnect', 'book_change', 'trade']
  )

  assert.deepStrictEqual(
    await replayed(marker(undefined, 'scheduled_refresh')),
    emptyLine.map((m) =>
      m.type === 'disconnect'
        ? { type: 'disconnect', exchange: 'binance', localTimestamp: at(2), symbols: undefined, reason: 'scheduled_refresh' }
        : m
    )
  )

  const wholeChannels = await replayed(marker([{ channels: ['depth', 'depthSnapshot', 'trade'] }]))
  assert.deepStrictEqual(
    wholeChannels.filter((m) => m.type !== 'disconnect'),
    emptyLine.filter((m) => m.type !== 'disconnect')
  )
  assert.deepStrictEqual(
    wholeChannels.filter((m) => m.type === 'disconnect'),
    [
      { type: 'disconnect', exchange: 'binance', localTimestamp: at(2), symbols: undefined, dataType: 'trade' },
      { type: 'disconnect', exchange: 'binance', localTimestamp: at(2), symbols: undefined, dataType: 'book_change' }
    ]
  )
})
