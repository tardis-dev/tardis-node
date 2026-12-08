import { test } from 'node:test'
import { assert } from './assertions.ts'
import { parseISODateWithMicroseconds } from '../dist/handy.js'
import { normalizeBookChanges } from '../dist/index.js'

test('Hyperliquid normalizes recorded l2 snapshots and indexed updates', () => {
  // Consecutive xyz:LRCX messages from the Tokyo recorder minute 2026-12-08 00:00 UTC.
  const recordedLines = [
    `2026-12-08T00:00:03.7427293Z {"channel":"l2","data":{"s":{"coin":"xyz:LRCX","time":1796688003183,"levels":[[{"px":"189.4","sz":"0.07","n":1},{"px":"189.3","sz":"5.28","n":1},{"px":"189.29","sz":"0.07","n":1},{"px":"189.25","sz":"1.73","n":1},{"px":"189.22","sz":"9.66","n":1},{"px":"189.21","sz":"9.53","n":1},{"px":"189.19","sz":"26.42","n":1},{"px":"189.05","sz":"26.44","n":1},{"px":"188.98","sz":"0.1","n":1},{"px":"188.87","sz":"26.47","n":1},{"px":"188.77","sz":"1.61","n":1},{"px":"188.56","sz":"26.51","n":1},{"px":"188.24","sz":"527.15","n":1},{"px":"188.19","sz":"26.56","n":1},{"px":"188.0","sz":"15.79","n":1},{"px":"187.3","sz":"8.68","n":1},{"px":"187.2","sz":"0.12","n":1},{"px":"186.9","sz":"0.69","n":1},{"px":"186.11","sz":"15.79","n":1},{"px":"186.09","sz":"17.48","n":1}],[{"px":"189.71","sz":"7.0","n":2},{"px":"189.74","sz":"5.27","n":1},{"px":"189.75","sz":"5.34","n":2},{"px":"189.77","sz":"9.55","n":1},{"px":"189.82","sz":"9.64","n":1},{"px":"189.84","sz":"0.07","n":1},{"px":"189.87","sz":"7.8","n":1},{"px":"189.94","sz":"6.01","n":1},{"px":"189.97","sz":"26.31","n":1},{"px":"190.0","sz":"0.12","n":1},{"px":"190.21","sz":"26.28","n":1},{"px":"190.36","sz":"0.09","n":1},{"px":"190.5","sz":"0.1","n":1},{"px":"190.57","sz":"26.23","n":1},{"px":"190.61","sz":"1.59","n":1},{"px":"190.65","sz":"26.22","n":1},{"px":"190.92","sz":"523.77","n":1},{"px":"190.93","sz":"26.18","n":1},{"px":"191.81","sz":"15.79","n":1},{"px":"192.4","sz":"0.07","n":1}]]}}}`,
    `2026-12-08T00:00:03.8478267Z {"channel":"l2","data":{"u":{"c":"xyz:LRCX","t":1796688003183,"l":[[{"p":"189.21","s":"9.53"},{"p":"186.09","s":"17.48"}],[{"p":"192.4","s":"0.07"}]],"r":[[6,3],[5]]}}}`,
    `2026-12-08T00:00:04.0754511Z {"channel":"l2","data":{"u":{"c":"xyz:LRCX","t":1796688003691,"l":[[{"p":"189.26","s":"5.28"},{"p":"189.2","s":"5.29"}],[{"p":"192.72","s":"8.44"},{"p":"193.58","s":"7.0"},{"p":"193.65","s":"16.8"}]],"r":[[19,18],[3,4,7]]}}}`,
    `2026-12-08T00:00:04.6458768Z {"channel":"l2","data":{"u":{"c":"xyz:LRCX","t":1796688004208,"l":[[{"p":"189.3","s":"7.01"},{"p":"189.23","s":"5.28"},{"p":"189.22","s":"58.58"}],[{"p":"189.72","s":"9.65"},{"p":"189.75","s":"14.88"},{"p":"189.86","s":"5.27"}]],"r":[[19],[18,19]]}}}`
  ]
  // The test recorder switched before the public replay cutover. Select the l2 mapper for these lines.
  const mapper = normalizeBookChanges('hyperliquid', new Date('2026-12-14T00:00:00.000Z'))
  const [snapshot, coveredUpdate, firstUpdate, secondUpdate] = recordedLines.map((line) => {
    const separator = line.indexOf(' ')
    const localTimestamp = parseISODateWithMicroseconds(line.slice(0, separator))
    return [...mapper.map(JSON.parse(line.slice(separator + 1)), localTimestamp)!]
  })

  assert.strictEqual(snapshot.length, 1)
  assert.strictEqual(snapshot[0].isSnapshot, true)
  assert.strictEqual(snapshot[0].symbol, 'XYZ:LRCX')
  assert.deepStrictEqual(snapshot[0].timestamp, new Date(1796688003183))
  assert.deepStrictEqual(snapshot[0].localTimestamp, parseISODateWithMicroseconds('2026-12-08T00:00:03.7427293Z'))
  assert.strictEqual(snapshot[0].bids.length, 20)
  assert.strictEqual(snapshot[0].asks.length, 20)
  assert.deepStrictEqual(snapshot[0].bids[0], { price: 189.4, amount: 0.07 })
  assert.deepStrictEqual(snapshot[0].asks[0], { price: 189.71, amount: 7 })
  assert.deepStrictEqual(coveredUpdate, [])

  assert.deepStrictEqual(firstUpdate, [
    {
      type: 'book_change',
      symbol: 'XYZ:LRCX',
      exchange: 'hyperliquid',
      isSnapshot: false,
      bids: [
        { price: 186.09, amount: 0 },
        { price: 186.11, amount: 0 },
        { price: 189.26, amount: 5.28 },
        { price: 189.2, amount: 5.29 }
      ],
      asks: [
        { price: 189.77, amount: 0 },
        { price: 189.82, amount: 0 },
        { price: 189.94, amount: 0 },
        { price: 192.72, amount: 8.44 },
        { price: 193.58, amount: 7 },
        { price: 193.65, amount: 16.8 }
      ],
      timestamp: new Date(1796688003691),
      localTimestamp: parseISODateWithMicroseconds('2026-12-08T00:00:04.0754511Z')
    }
  ])

  // These removals must use the previous update's price levels, including the newly inserted asks.
  assert.deepStrictEqual(secondUpdate, [
    {
      type: 'book_change',
      symbol: 'XYZ:LRCX',
      exchange: 'hyperliquid',
      isSnapshot: false,
      bids: [
        { price: 186.9, amount: 0 },
        { price: 189.3, amount: 7.01 },
        { price: 189.23, amount: 5.28 },
        { price: 189.22, amount: 58.58 }
      ],
      asks: [
        { price: 193.58, amount: 0 },
        { price: 193.65, amount: 0 },
        { price: 189.72, amount: 9.65 },
        { price: 189.75, amount: 14.88 },
        { price: 189.86, amount: 5.27 }
      ],
      timestamp: new Date(1796688004208),
      localTimestamp: parseISODateWithMicroseconds('2026-12-08T00:00:04.6458768Z')
    }
  ])
})
