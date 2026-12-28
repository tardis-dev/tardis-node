import { once } from 'node:events'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, test } from 'node:test'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { assert } from './assertions.ts'
import { startRecordedApi } from './helpers/recordedapi.ts'
import { init, normalizeTrades, replay, replayNormalized } from '../dist/index.js'
import { getOptions } from '../dist/options.js'

describe('replay validation', () => {
  test('asks the Tardis API unless another endpoint is set', () => {
    assert.strictEqual(getOptions().endpoint, 'https://api.tardis.dev/v1')
  })

  test('replays and normalizes a fixed two-minute Coinbase slice from the Tardis API', { timeout: 60_000 }, async (t) => {
    const api = await startRecordedApi()
    const cacheDir = mkdtempSync(path.join(os.tmpdir(), 'tardis-node-replay-e2e-'))
    const from = '2019-06-01T00:00:00.000Z'
    const to = '2019-06-01T00:02:00.000Z'

    try {
      init({ endpoint: api.endpoint, cacheDir })
      const rawMessages = []
      const normalizedMessages = []

      for await (const message of replay({
        exchange: 'coinbase',
        from,
        to,
        filters: [{ channel: 'match', symbols: ['ZEC-USDC'] }]
      })) {
        rawMessages.push(message)
      }

      for await (const message of replayNormalized({ exchange: 'coinbase', symbols: ['ZEC-USDC'], from, to }, normalizeTrades)) {
        normalizedMessages.push(message)
      }

      assert.ok(rawMessages.length > 0)
      assert.strictEqual(normalizedMessages.length, rawMessages.length)
      assert.ok(readdirSync(cacheDir, { recursive: true, encoding: 'utf8' }).some((filePath) => /\.json\.(?:gz|zst)$/.test(filePath)))
      t.assert.snapshot({ rawMessages, normalizedMessages })
    } finally {
      init()
      api.close()
      rmSync(cacheDir, { force: true, recursive: true })
    }
  })

  test('yields nothing when the last minute of the range is denied', { timeout: 10_000 }, async () => {
    const cacheDir = mkdtempSync(path.join(os.tmpdir(), 'tardis-node-boundary-'))
    let sawFirst = false
    let firstFinished = false
    let pendingLastResponse: ServerResponse | undefined
    let releaseTimer: ReturnType<typeof setTimeout> | undefined
    let deadlockTimer: ReturnType<typeof setTimeout> | undefined

    const sendLastResponse = (status: number, body: string) => {
      if (pendingLastResponse === undefined) {
        return
      }
      if (deadlockTimer !== undefined) {
        clearTimeout(deadlockTimer)
        deadlockTimer = undefined
      }
      const response = pendingLastResponse
      pendingLastResponse = undefined
      response.writeHead(status, { 'Content-Type': 'text/plain' }).end(body)
    }

    const scheduleLast401 = () => {
      if (!firstFinished || pendingLastResponse === undefined || releaseTimer !== undefined) {
        return
      }
      // Wait briefly after the first response finishes so a premature publish would yield before the 401.
      releaseTimer = setTimeout(() => {
        releaseTimer = undefined
        sendLastResponse(401, 'last denied')
      }, 400)
    }

    const server = createServer((request, response) => {
      const offset = new URL(request.url!, 'http://localhost').searchParams.get('offset')
      if (offset === '0') {
        sawFirst = true
        response.once('finish', () => {
          firstFinished = true
          scheduleLast401()
        })
        const body = gzipSync(Buffer.from('2026-07-01T00:00:00.0000000Z {"sequence":0}\n'))
        response
          .writeHead(200, {
            'Content-Encoding': 'gzip',
            'X-Slice-Size': 1,
            'X-Suggested-Slice-Size': 1
          })
          .end(body)
        return
      }

      if (offset === '2') {
        // Hold offset 2 until offset 0 arrives so sequential boundary checks fail instead of passing silently.
        pendingLastResponse = response
        deadlockTimer = setTimeout(() => {
          sendLastResponse(400, 'offset 0 never arrived concurrently')
        }, 3_000)
        scheduleLast401()
        return
      }

      response.writeHead(500).end(`unexpected offset ${offset}`)
    })

    server.listen(0, '127.0.0.1')
    await once(server, 'listening')

    try {
      init({
        endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
        cacheDir,
        dataFeedCompression: 'gzip'
      })

      const yielded = []
      await assert.rejects(
        async () => {
          for await (const message of replay({
            exchange: 'binance',
            from: '2026-07-01T00:00:00.000Z',
            to: '2026-07-01T00:03:00.000Z',
            filters: [{ channel: 'trade', symbols: ['btcusdt'] }]
          })) {
            yielded.push(message)
          }
        },
        (err: any) => {
          assert.ok(String(err?.message ?? err).includes('401'))
          assert.ok(String(err?.message ?? err).includes('last denied'))
          return true
        }
      )
      assert.strictEqual(sawFirst, true)
      assert.strictEqual(yielded.length, 0)
    } finally {
      if (releaseTimer !== undefined) {
        clearTimeout(releaseTimer)
      }
      if (deadlockTimer !== undefined) {
        clearTimeout(deadlockTimer)
      }
      init()
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
      rmSync(cacheDir, { force: true, recursive: true })
    }
  })
})
