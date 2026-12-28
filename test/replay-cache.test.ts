import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import os from 'node:os'
import path from 'node:path'
import { gzipSync, zstdCompressSync } from 'node:zlib'
import { init, replay } from '../dist/index.js'
import { assert } from './assertions.ts'

for (const compression of ['zstd', 'gzip'] as const) {
  test(`replays every minute once and reuses only slices of the same request (${compression})`, { timeout: 10_000 }, async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), 'tardis-node-compression-'))
    const encodings: (string | undefined)[] = []
    const server = createServer((request, response) => {
      encodings.push(request.headers['accept-encoding'])
      const query = new URL(request.url!, 'http://localhost').searchParams
      const [{ symbols }] = JSON.parse(query.get('filters')!)
      const sliceSize = Number(query.get('sliceSize') ?? 1)
      const minutes = Array.from({ length: sliceSize }, (_, index) => {
        const minute = Number(query.get('offset')) + index
        return Buffer.from(`2026-07-01T00:0${minute}:00.0000000Z ["${symbols[0]}",${minute}]\n`)
      })
      const body =
        compression === 'gzip' ? gzipSync(Buffer.concat(minutes)) : Buffer.concat(minutes.map((minute) => zstdCompressSync(minute)))
      response.writeHead(200, { 'Content-Encoding': compression, 'X-Slice-Size': sliceSize, 'X-Suggested-Slice-Size': 3 }).end(body)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')

    try {
      init({
        endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
        cacheDir: tempDir,
        dataFeedCompression: compression
      })
      // The first and the last minute are always requested, to check access to the whole range.
      for (const [symbol, minutes, requestsCount] of [
        ['btcusdt', 6, 4],
        ['btcusdt', 6, 2],
        ['btcusdt', 3, 3],
        ['ethusdt', 3, 3]
      ] as const) {
        encodings.length = 0
        const options = { exchange: 'binance' as const, from: '2026-07-01T00:00:00.000Z', to: `2026-07-01T00:0${minutes}:00.000Z` }
        const messages = await Array.fromAsync(replay({ ...options, filters: [{ channel: 'trade', symbols: [symbol] }] }))
        assert.deepStrictEqual(
          messages.map(({ message }) => message),
          Array.from({ length: minutes }, (_, minute) => [symbol, minute])
        )
        assert.deepStrictEqual(encodings, Array(requestsCount).fill(compression === 'gzip' ? 'gzip' : 'zstd, gzip'))
      }
    } finally {
      init()
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
      rmSync(tempDir, { force: true, recursive: true })
    }
  })
}
