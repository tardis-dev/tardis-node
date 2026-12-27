import { test } from 'node:test'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { download } from '../dist/handy.js'
import { assert } from './assertions.ts'

test('does not cache a response shorter than its content length', async () => {
  let requestsCount = 0
  const server = await startServer((_request, response) => {
    requestsCount++
    if (requestsCount === 1) {
      response.writeHead(200, { Connection: 'close', 'Content-Encoding': 'zstd', 'Content-Length': '10' }).end('abc')
    } else {
      response.writeHead(404).end()
    }
  })
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'tardis-node-http-'))
  const downloadPath = path.join(tempDir, 'slice.json')

  try {
    await assert.rejects(
      download({
        url: `${server.url}/data`,
        downloadPath,
        userAgent: 'tardis-node-test',
        apiKey: '',
        appendContentEncodingExtension: true
      })
    )
    assert.strictEqual(requestsCount, 2)
    assert.strictEqual(existsSync(`${downloadPath}.zst`), false)
    assert.deepStrictEqual(readdirSync(tempDir), [])
  } finally {
    rmSync(tempDir, { force: true, recursive: true })
    await server.close()
  }
})

async function startServer(handler: (request: IncomingMessage, response: ServerResponse) => void | Promise<void>) {
  const server = createServer((request, response) => {
    void Promise.resolve(handler(request, response)).catch((error) => response.destroy(error))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo

  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error === undefined ? resolve() : reject(error))))
  }
}
