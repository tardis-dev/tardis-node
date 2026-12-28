import { describe, mock, test } from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type RequestListener, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { assert } from './assertions.ts'
import os from 'os'
import path from 'path'
import * as handy from '../dist/handy.js'
import { init } from '../dist/options.js'

const RANGE_SIZE = 64 * 1024

mock.module('../dist/handy.js', {
  exports: {
    ...handy,
    downloadDatasetFile: (options: Parameters<typeof handy.downloadDatasetFile>[0]) =>
      handy.downloadDatasetFile({ ...options, rangeSize: RANGE_SIZE })
  }
})
const { downloadDatasets } = await import('../dist/downloaddatasets.js')

const DATASET: Parameters<typeof downloadDatasets>[0] = {
  exchange: 'deribit' as const,
  dataTypes: ['trades'],
  symbols: ['BTC-PERPETUAL'],
  from: '2024-01-01',
  to: '2024-01-02'
}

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

describe('downloadDatasets in byte ranges', () => {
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
      await downloadDatasets({ ...DATASET, downloadDir: tempDir })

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
      await downloadDatasets({ ...DATASET, downloadDir: tempDir, verifyMd5: true })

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

  test('with verifyMd5, keeps a dataset whose storage ETag is multipart and not a file MD5, and skips it when it exists', async () => {
    let requests = 0
    const api = await listen((request, response) => {
      requests++
      sendRange(request, response, Buffer.from('dataset'), { etag: '"0123456789abcdef0123456789abcdef-3"' })
    })
    const downloadDir = createTempDir()

    try {
      init({ datasetsEndpoint: `${api.url}/v1` })
      const options = { ...DATASET, symbols: ['BTC/USD'], downloadDir, verifyMd5: true, skipIfExists: true }
      await downloadDatasets(options)
      await downloadDatasets(options)

      assert.strictEqual(requests, 1)
      assert.strictEqual(readFileSync(path.join(downloadDir, 'deribit_trades_2024-01-01_BTC-USD.csv.gz'), 'utf8'), 'dataset')
    } finally {
      init()
      rmSync(downloadDir, { force: true, recursive: true })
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
        await downloadDatasets({ ...DATASET, downloadDir: tempDir })

        assert.strictEqual(readFileSync(path.join(tempDir, LARGE_DATASET_PATH)).equals(exportedAgain), true)
      } finally {
        init()
        rmSync(tempDir, { force: true, recursive: true })
        await api.close()
      }
    })
  }
})
