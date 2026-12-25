import { after, before, describe, mock, test } from 'node:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type RequestListener, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { assert } from './assertions.ts'
import { requestedWaits } from './instant-waits.ts'
import os from 'os'
import path from 'path'
import { gunzipSync } from 'node:zlib'
import * as handy from '../dist/handy.js'
import { init } from '../dist/options.js'
import { describeLive } from './live.ts'

let testRangeSize: number | undefined
mock.module('../dist/handy.js', {
  exports: {
    ...handy,
    downloadDatasetFile: (options: Parameters<typeof handy.downloadDatasetFile>[0]) =>
      handy.downloadDatasetFile(testRangeSize === undefined ? options : { ...options, rangeSize: testRangeSize })
  }
})
const { downloadDatasets, sanitizeForFilename } = await import('../dist/downloaddatasets.js')

const LIVE_DATASET: Parameters<typeof downloadDatasets>[0] = {
  exchange: 'deribit' as const,
  dataTypes: ['trades'],
  symbols: ['BTC-PERPETUAL'],
  from: '2024-01-01',
  to: '2024-01-02'
}

const RANGE_SIZE = 64 * 1024
const LARGE_DATASET_PATH = 'deribit_trades_2024-01-01_BTC-PERPETUAL.csv.gz'

function createTempDir() {
  return mkdtempSync(path.join(os.tmpdir(), 'tardis-node-download-datasets-'))
}

function sendRange(request: IncomingMessage, response: ServerResponse, body: Buffer, headers: Record<string, string> = {}) {
  const [start, end] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range!)!.slice(1).map(Number)
  if (start >= body.length) {
    response.writeHead(416).end()
    return
  }
  const lastByte = Math.min(end, body.length - 1)
  response
    .writeHead(206, { ...headers, 'content-range': `bytes ${start}-${lastByte}/${body.length}`, 'content-length': lastByte - start + 1 })
    .end(body.subarray(start, lastByte + 1))
}

async function listen(handler: RequestListener) {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error === undefined ? resolve() : reject(error))))
  }
}

describe('sanitizeForFilename', () => {
  test('replaces filesystem-invalid characters', () => {
    assert.strictEqual(sanitizeForFilename('a?b/c:d*e<f>g|h"i\\j'), 'a-b-c-d-e-f-g-h-i-j')
  })

  test('leaves normal symbols unchanged', () => {
    assert.strictEqual(sanitizeForFilename('BTCUSDT'), 'BTCUSDT')
    assert.strictEqual(sanitizeForFilename('BTC-USDT'), 'BTC-USDT')
    assert.strictEqual(sanitizeForFilename('BTC_USDT'), 'BTC_USDT')
  })
})

describe('downloadDatasets', () => {
  test('checks the first missing file before sharing the request limit across symbols', async () => {
    const tempDir = createTempDir()
    const requests: string[] = []
    const overlap = Promise.withResolvers<void>()
    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      overlap.resolve()
    }, 5000)
    const api = await listen((request, response) => {
      requests.push(path.basename(request.url!))
      if (requests.length === 3) overlap.resolve()
      if (requests.length === 2) void overlap.promise.then(() => response.end(request.url))
      else response.end(request.url)
    })
    try {
      init({ datasetsEndpoint: api.url })
      const symbols = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE']
      writeFileSync(path.join(tempDir, 'deribit_trades_2024-01-01_BTC.csv.gz'), 'cached')
      await downloadDatasets({ ...LIVE_DATASET, symbols, concurrentSymbols: true, concurrency: 2, downloadDir: tempDir })
      assert.strictEqual(timedOut, false)
      assert.strictEqual(requests[0], 'ETH.csv.gz')
      assert.strictEqual(requests.length, 4)
      for (const symbol of symbols.slice(1)) {
        const file = path.join(tempDir, `deribit_trades_2024-01-01_${symbol}.csv.gz`)
        assert.strictEqual(readFileSync(file, 'utf8'), `/deribit/trades/2024/01/01/${symbol}.csv.gz`)
      }
    } finally {
      clearTimeout(timeout)
      init()
      rmSync(tempDir, { force: true, recursive: true })
      await api.close()
    }
  })

  test('keeps the requested day when a custom filename changes its date', async () => {
    const tempDir = createTempDir()
    const api = await listen((request, response) => response.end(request.url))
    try {
      init({ datasetsEndpoint: api.url })
      await downloadDatasets({
        ...LIVE_DATASET,
        symbols: ['BTC', 'ETH'],
        downloadDir: tempDir,
        getFilename: ({ symbol, date }) => {
          date.setUTCDate(date.getUTCDate() + 1)
          return symbol
        }
      })
      assert.strictEqual(readFileSync(path.join(tempDir, 'ETH'), 'utf8'), '/deribit/trades/2024/01/01/ETH.csv.gz')
    } finally {
      init()
      rmSync(tempDir, { force: true, recursive: true })
      await api.close()
    }
  })

  test('does not start the rest of a one-day batch when access is denied', async () => {
    const tempDir = createTempDir()
    let requests = 0
    const api = await listen((_request, response) => {
      requests++
      response.writeHead(401).end()
    })
    try {
      init({ datasetsEndpoint: api.url })
      writeFileSync(path.join(tempDir, 'deribit_trades_2024-01-01_BTC.csv.gz'), 'cached')
      await assert.rejects(
        downloadDatasets({ ...LIVE_DATASET, symbols: ['BTC', 'ETH', 'SOL', 'XRP'], concurrentSymbols: true, downloadDir: tempDir }),
        {
          status: 401
        }
      )
      assert.strictEqual(requests, 1)
    } finally {
      init()
      rmSync(tempDir, { force: true, recursive: true })
      await api.close()
    }
  })

  test('stops at a denied symbol by default and finishes only the current batch when opted in', async () => {
    const tempDir = createTempDir()
    const requests: string[] = []
    const api = await listen((request, response) => {
      const file = path.basename(request.url!)
      requests.push(file)
      if (file === 'ETH.csv.gz') response.writeHead(403).end()
      else response.end(file)
    })
    try {
      init({ datasetsEndpoint: api.url })
      const options = { ...LIVE_DATASET, symbols: ['BTC', 'ETH', 'SOL', 'XRP'], concurrency: 2, downloadDir: tempDir }
      await assert.rejects(downloadDatasets(options), { status: 403 })
      assert.deepStrictEqual(requests, ['BTC.csv.gz', 'ETH.csv.gz'])
      requests.length = 0
      await assert.rejects(downloadDatasets({ ...options, concurrentSymbols: true, skipIfExists: false }), { status: 403 })
      assert.deepStrictEqual(requests.sort(), ['BTC.csv.gz', 'ETH.csv.gz', 'SOL.csv.gz'])
      assert.strictEqual(readFileSync(path.join(tempDir, 'deribit_trades_2024-01-01_SOL.csv.gz'), 'utf8'), 'SOL.csv.gz')
    } finally {
      init()
      rmSync(tempDir, { force: true, recursive: true })
      await api.close()
    }
  })

  test('uses a filesystem-safe symbol and leaves an existing file untouched', async () => {
    const tempDir = createTempDir()
    const existingFile = path.join(tempDir, 'deribit_trades_2024-01-01_BTC-USD.csv.gz')

    try {
      writeFileSync(existingFile, 'existing')

      await downloadDatasets({
        ...LIVE_DATASET,
        symbols: ['BTC/USD'],
        downloadDir: tempDir,
        skipIfExists: true
      })

      assert.strictEqual(readFileSync(existingFile, 'utf8'), 'existing')
    } finally {
      rmSync(tempDir, { force: true, recursive: true })
    }
  })

  test('uses the datasets endpoint and API key set by init()', async () => {
    const requests: { url: string | undefined; authorization: string | undefined }[] = []
    const server = createServer((request, response) => {
      requests.push({ url: request.url, authorization: request.headers.authorization })
      response.writeHead(200).end('dataset')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address() as AddressInfo
    const tempDir = createTempDir()

    try {
      init({ datasetsEndpoint: `http://127.0.0.1:${address.port}/v1`, apiKey: 'init-api-key' })

      await downloadDatasets({ ...LIVE_DATASET, downloadDir: tempDir })

      assert.deepStrictEqual(requests, [
        { url: '/v1/deribit/trades/2024/01/01/BTC-PERPETUAL.csv.gz', authorization: 'Bearer init-api-key' }
      ])
      assert.strictEqual(readFileSync(path.join(tempDir, 'deribit_trades_2024-01-01_BTC-PERPETUAL.csv.gz'), 'utf8'), 'dataset')
    } finally {
      init()
      rmSync(tempDir, { force: true, recursive: true })
      await new Promise<void>((resolve, reject) => server.close((error) => (error === undefined ? resolve() : reject(error))))
    }
  })
})

describe('downloadDatasets in byte ranges', () => {
  before(() => {
    testRangeSize = RANGE_SIZE
  })
  after(() => {
    testRangeSize = undefined
  })

  test('downloads a large dataset in byte ranges through the API', async () => {
    const dataset = randomBytes(2 * RANGE_SIZE + 1000)
    const ranges: (string | undefined)[] = []
    const api = await listen((request, response) => {
      ranges.push(request.headers.range)
      sendRange(request, response, dataset)
    })
    const tempDir = createTempDir()

    try {
      init({ datasetsEndpoint: `${api.url}/v1`, apiKey: 'api-key' })
      await downloadDatasets({ ...LIVE_DATASET, downloadDir: tempDir })

      assert.strictEqual(readFileSync(path.join(tempDir, LARGE_DATASET_PATH)).equals(dataset), true)
      assert.strictEqual(ranges[0], `bytes=0-${RANGE_SIZE - 1}`)
      assert.deepStrictEqual(
        ranges.slice(1).sort(),
        [`bytes=${RANGE_SIZE}-${2 * RANGE_SIZE - 1}`, `bytes=${2 * RANGE_SIZE}-${3 * RANGE_SIZE - 1}`].sort()
      )
    } finally {
      init()
      rmSync(tempDir, { force: true, recursive: true })
      await api.close()
    }
  })

  test('reuses a storage redirect for the remaining ranges and renews it after it expires, past a failed renewal', async () => {
    const dataset = randomBytes(2 * RANGE_SIZE + 1000)
    const apiAuthorizations: (string | undefined)[] = []
    const storageAuthorizations: (string | undefined)[] = []
    const storage = await listen((request, response) => {
      storageAuthorizations.push(request.headers.authorization)
      if (request.url === '/dataset?signature=first' && request.headers.range !== `bytes=0-${RANGE_SIZE - 1}`) {
        response.writeHead(403).end('Request has expired')
        return
      }
      sendRange(request, response, dataset)
    })
    const api = await listen((request, response) => {
      apiAuthorizations.push(request.headers.authorization)
      if (apiAuthorizations.length === 2) {
        response.writeHead(500, { 'content-type': 'application/json' }).end('{"code":100,"message":"Internal error"}')
        return
      }
      response
        .writeHead(302, { location: `${storage.url}/dataset?signature=${apiAuthorizations.length === 1 ? 'first' : 'renewed'}` })
        .end()
    })
    const tempDir = createTempDir()

    try {
      init({ datasetsEndpoint: `${api.url}/v1`, apiKey: 'api-key' })
      await downloadDatasets({ ...LIVE_DATASET, downloadDir: tempDir })

      assert.strictEqual(readFileSync(path.join(tempDir, LARGE_DATASET_PATH)).equals(dataset), true)
      // The first range, then one range for the failed renewal and one for the renewal, all with the key.
      assert.deepStrictEqual(apiAuthorizations, ['Bearer api-key', 'Bearer api-key', 'Bearer api-key'])
      assert.deepStrictEqual(new Set(storageAuthorizations), new Set([undefined]))
    } finally {
      init()
      rmSync(tempDir, { force: true, recursive: true })
      await api.close()
      await storage.close()
    }
  })

  test('fails with the API error when the API refuses to renew an expired storage redirect', async () => {
    const dataset = randomBytes(2 * RANGE_SIZE + 1000)
    let apiRequests = 0
    const storage = await listen((request, response) => {
      if (request.headers.range !== `bytes=0-${RANGE_SIZE - 1}`) {
        response.writeHead(403).end('Request has expired')
        return
      }
      sendRange(request, response, dataset)
    })
    const api = await listen((_, response) => {
      apiRequests++
      if (apiRequests === 1) {
        response.writeHead(302, { location: `${storage.url}/dataset` }).end()
        return
      }
      response.writeHead(401, { 'content-type': 'application/json' }).end('{"code":11,"message":"Invalid API key"}')
    })
    const tempDir = createTempDir()

    try {
      init({ datasetsEndpoint: `${api.url}/v1`, apiKey: 'api-key' })
      await assert.rejects(downloadDatasets({ ...LIVE_DATASET, downloadDir: tempDir }), { status: 401 })
      assert.strictEqual(apiRequests, 2)
    } finally {
      init()
      rmSync(tempDir, { force: true, recursive: true })
      await api.close()
      await storage.close()
    }
  })

  test('waits for Retry-After when a range is rate limited', async () => {
    const dataset = randomBytes(RANGE_SIZE + 1000)
    const requests: string[] = []
    const api = await listen((request, response) => {
      requests.push(`${request.url} ${request.headers.range}`)
      if (requests.length === 2) {
        response.writeHead(429, { 'Retry-After': '1' }).end('rate limited')
        return
      }
      sendRange(request, response, dataset)
    })
    const tempDir = createTempDir()

    try {
      init({ datasetsEndpoint: `${api.url}/v1`, apiKey: 'api-key' })
      const waitsBefore = requestedWaits.length
      await downloadDatasets({ ...LIVE_DATASET, downloadDir: tempDir })

      assert.strictEqual(readFileSync(path.join(tempDir, LARGE_DATASET_PATH)).equals(dataset), true)
      const datasetUrl = '/v1/deribit/trades/2024/01/01/BTC-PERPETUAL.csv.gz'
      const secondRange = `bytes=${RANGE_SIZE}-${2 * RANGE_SIZE - 1}`
      assert.deepStrictEqual(requests, [
        `${datasetUrl} bytes=0-${RANGE_SIZE - 1}`,
        `${datasetUrl} ${secondRange}`,
        `${datasetUrl}?retryAttempt=1 ${secondRange}`
      ])
      const waits = requestedWaits.slice(waitsBefore)
      assert.ok(
        waits.some((delayMS) => delayMS >= 1000 && delayMS < 2000),
        `retries after Retry-After plus jitter, waited ${waits}`
      )
    } finally {
      init()
      rmSync(tempDir, { force: true, recursive: true })
      await api.close()
    }
  })

  test('with verifyMd5, downloads the dataset again when its ranges do not match the announced MD5', async () => {
    const dataset = randomBytes(RANGE_SIZE + 1000)
    const md5 = createHash('md5').update(dataset).digest('hex')
    const ranges: (string | undefined)[] = []
    const api = await listen((request, response) => {
      ranges.push(request.headers.range)
      const corrupted = ranges.length === 2 ? Buffer.concat([dataset.subarray(0, RANGE_SIZE), randomBytes(1000)]) : dataset
      sendRange(request, response, corrupted, { 'x-md5': `"${md5}"` })
    })
    const tempDir = createTempDir()

    try {
      init({ datasetsEndpoint: `${api.url}/v1`, apiKey: 'api-key' })
      await downloadDatasets({ ...LIVE_DATASET, downloadDir: tempDir, verifyMd5: true })

      assert.strictEqual(readFileSync(path.join(tempDir, LARGE_DATASET_PATH)).equals(dataset), true)
      const firstRange = `bytes=0-${RANGE_SIZE - 1}`
      const secondRange = `bytes=${RANGE_SIZE}-${2 * RANGE_SIZE - 1}`
      assert.deepStrictEqual(ranges, [firstRange, secondRange, firstRange, secondRange])
    } finally {
      init()
      rmSync(tempDir, { force: true, recursive: true })
      await api.close()
    }
  })

  test('with verifyMd5, keeps a dataset whose storage ETag is multipart and not a file MD5', async () => {
    let requests = 0
    const api = await listen((request, response) => {
      requests++
      sendRange(request, response, Buffer.from('dataset'), { etag: '"0123456789abcdef0123456789abcdef-3"' })
    })
    const tempDir = createTempDir()

    try {
      init({ datasetsEndpoint: `${api.url}/v1` })
      await downloadDatasets({ ...LIVE_DATASET, downloadDir: tempDir, verifyMd5: true })

      assert.strictEqual(requests, 1)
      assert.strictEqual(readFileSync(path.join(tempDir, LARGE_DATASET_PATH), 'utf8'), 'dataset')
    } finally {
      init()
      rmSync(tempDir, { force: true, recursive: true })
      await api.close()
    }
  })

  for (const [change, exportedAgainSize] of [
    ['larger', 2 * RANGE_SIZE + 2000],
    ['smaller', RANGE_SIZE + 1000],
    ['with the same size', 2 * RANGE_SIZE + 1000]
  ] as const) {
    test(`starts over when the dataset is exported again ${change} during download`, async () => {
      const exported = randomBytes(2 * RANGE_SIZE + 1000)
      const exportedAgain = randomBytes(exportedAgainSize)
      let requests = 0
      const api = await listen((request, response) => {
        requests++
        const dataset = requests === 1 ? exported : exportedAgain
        // Only an export with the same size depends on the announced MD5; the others must start over on the size alone.
        const headers: Record<string, string> =
          exportedAgainSize === exported.length ? { 'x-md5': `"${createHash('md5').update(dataset).digest('hex')}"` } : {}
        sendRange(request, response, dataset, headers)
      })
      const tempDir = createTempDir()

      try {
        init({ datasetsEndpoint: `${api.url}/v1`, apiKey: 'api-key' })
        await downloadDatasets({ ...LIVE_DATASET, downloadDir: tempDir })

        assert.strictEqual(readFileSync(path.join(tempDir, LARGE_DATASET_PATH)).equals(exportedAgain), true)
      } finally {
        init()
        rmSync(tempDir, { force: true, recursive: true })
        await api.close()
      }
    })
  }
})

describeLive('downloadDatasets live', () => {
  test('downloads public first-day-of-month dataset without api key', { timeout: 60_000 }, async () => {
    const tempDir = createTempDir()
    const filePath = path.join(tempDir, 'deribit_trades_2024-01-01_BTC-PERPETUAL.csv.gz')

    try {
      await downloadDatasets({
        ...LIVE_DATASET,
        downloadDir: tempDir
      })

      assert.strictEqual(existsSync(filePath), true)

      const decompressed = gunzipSync(readFileSync(filePath)).toString('utf8')
      const [header, firstRow] = decompressed.trim().split('\n')

      assert.strictEqual(header, 'exchange,symbol,timestamp,local_timestamp,id,side,price,amount')
      assert.strictEqual(firstRow.startsWith('deribit,BTC-PERPETUAL,'), true)
    } finally {
      rmSync(tempDir, { force: true, recursive: true })
    }
  })

  test('uses custom filename for live download', { timeout: 60_000 }, async () => {
    const tempDir = createTempDir()
    const seenSymbols: string[] = []
    const customFilePath = path.join(tempDir, 'custom/live-file.csv.gz')

    try {
      await downloadDatasets({
        ...LIVE_DATASET,
        downloadDir: tempDir,
        getFilename: ({ symbol }) => {
          seenSymbols.push(symbol)
          return 'custom/live-file.csv.gz'
        }
      })

      assert.deepStrictEqual(seenSymbols, ['BTC-PERPETUAL'])
      assert.strictEqual(existsSync(customFilePath), true)
    } finally {
      rmSync(tempDir, { force: true, recursive: true })
    }
  })
})
