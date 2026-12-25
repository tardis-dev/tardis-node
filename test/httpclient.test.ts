import { test } from 'node:test'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { download, getJSON, HttpClientError, HttpError, postJSON } from '../dist/handy.js'
import { assert } from './assertions.ts'
import { requestedWaits } from './instant-waits.ts'

const execFileAsync = promisify(execFile)

test('retries a temporary GET failure and returns the HTTP response', async () => {
  let requestsCount = 0
  const server = await startServer((_request, response) => {
    requestsCount++
    if (requestsCount === 1) {
      response.writeHead(503, { 'Retry-After': '0' }).end('temporary failure')
      return
    }

    response.writeHead(200, { 'Content-Type': 'application/json', 'X-Test-Header': '123' }).end(JSON.stringify({ ok: true }))
  })

  try {
    const result = await getJSON<{ ok: boolean }>(`${server.url}/json`)

    assert.strictEqual(requestsCount, 2)
    assert.strictEqual(result.statusCode, 200)
    assert.strictEqual(result.headers['x-test-header'], '123')
    assert.deepStrictEqual(result.data, { ok: true })
  } finally {
    await server.close()
  }
})

test('sends a JSON POST body and retries when requested', async () => {
  const requests: { method: string | undefined; body: string }[] = []
  const server = await startServer(async (request, response) => {
    requests.push({ method: request.method, body: await readBody(request) })
    if (requests.length === 1) {
      response.writeHead(503, { 'Retry-After': '0' }).end('temporary failure')
      return
    }

    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true }))
  })

  try {
    const result = await postJSON<{ ok: boolean }>(`${server.url}/post`, { body: { ping: 'pong' }, retry: 3 })

    assert.deepStrictEqual(requests, [
      { method: 'POST', body: '{"ping":"pong"}' },
      { method: 'POST', body: '{"ping":"pong"}' }
    ])
    assert.deepStrictEqual(result.data, { ok: true })
  } finally {
    await server.close()
  }
})

test('does not retry an HTTP 418 response when it is excluded from retryable statuses', async () => {
  let requestsCount = 0
  const server = await startServer((_request, response) => {
    requestsCount++
    response.writeHead(418, { 'Retry-After': '120' }).end('IP banned')
  })

  try {
    await assert.rejects(
      getJSON(`${server.url}/json`, { retry: { limit: 10, statusCodes: [429, 500, 403] } }),
      (error) => error instanceof HttpClientError && error.status === 418 && error.retryAfterMS === 120_000 && requestsCount === 1
    )
  } finally {
    await server.close()
  }
})

test('follows one download redirect without forwarding authorization to another origin', { timeout: 5000 }, async () => {
  let redirectedAuthorization: string | undefined
  const target = await startServer((request, response) => {
    redirectedAuthorization = request.headers.authorization
    response.writeHead(200).end('redirected data')
  })
  const source = await startServer((request, response) => {
    assert.strictEqual(request.headers.authorization, 'Bearer secret')
    response.writeHead(302, { Location: `${target.url}/data` }).end()
  })
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'tardis-node-http-'))
  const downloadPath = path.join(tempDir, 'data.bin')

  try {
    await download({ url: `${source.url}/redirect`, downloadPath, userAgent: 'tardis-node-test', apiKey: 'secret' })

    assert.strictEqual(redirectedAuthorization, undefined)
    assert.strictEqual(readFileSync(downloadPath, 'utf8'), 'redirected data')
  } finally {
    rmSync(tempDir, { force: true, recursive: true })
    await source.close()
    await target.close()
  }
})

test(
  'reuses keep-alive sockets across consecutive 302 redirects with empty and small bodies while stripping cross-origin authorization',
  { timeout: 5000 },
  async () => {
    const sourceSockets = new Set<unknown>()
    const targetSockets = new Set<unknown>()
    const sourceAuthorizations: (string | undefined)[] = []
    const targetAuthorizations: (string | undefined)[] = []

    const target = await startServer((request, response) => {
      targetSockets.add(request.socket)
      targetAuthorizations.push(request.headers.authorization)
      response.writeHead(200).end(`payload:${request.url}`)
    })
    const source = await startServer((request, response) => {
      sourceSockets.add(request.socket)
      sourceAuthorizations.push(request.headers.authorization)
      const location = `${target.url}${request.url}`
      if (request.url === '/small-cl') {
        const body = 'Found. Redirecting to storage.'
        response.writeHead(302, { Location: location, 'Content-Length': String(Buffer.byteLength(body)) }).end(body)
        return
      }
      if (request.url === '/small-chunked') {
        response.writeHead(302, { Location: location, 'Transfer-Encoding': 'chunked' })
        response.write('Found. ')
        response.end('Redirecting.')
        return
      }
      response.writeHead(302, { Location: location }).end()
    })
    const tempDir = mkdtempSync(path.join(os.tmpdir(), 'tardis-node-http-'))

    try {
      const paths = ['/empty-1', '/small-cl', '/small-chunked', '/empty-2']
      for (const [index, requestPath] of paths.entries()) {
        const downloadPath = path.join(tempDir, `data-${index}.bin`)
        await download({ url: `${source.url}${requestPath}`, downloadPath, userAgent: 'tardis-node-test', apiKey: 'secret' })
        assert.strictEqual(readFileSync(downloadPath, 'utf8'), `payload:${requestPath}`)
      }

      assert.strictEqual(sourceSockets.size, 1)
      assert.strictEqual(targetSockets.size, 1)
      assert.deepStrictEqual(sourceAuthorizations, ['Bearer secret', 'Bearer secret', 'Bearer secret', 'Bearer secret'])
      assert.deepStrictEqual(targetAuthorizations, [undefined, undefined, undefined, undefined])
    } finally {
      rmSync(tempDir, { force: true, recursive: true })
      await source.close()
      await target.close()
    }
  }
)

test('reuses a keep-alive socket across a same-origin 302 redirect while keeping authorization', { timeout: 5000 }, async () => {
  const sockets = new Set<unknown>()
  const authorizations: (string | undefined)[] = []
  const server = await startServer((request, response) => {
    sockets.add(request.socket)
    authorizations.push(request.headers.authorization)
    if (request.url === '/redirect') {
      response.writeHead(302, { Location: '/data' }).end('Moved')
      return
    }
    response.writeHead(200).end('same-origin data')
  })
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'tardis-node-http-'))
  const downloadPath = path.join(tempDir, 'data.bin')

  try {
    await download({ url: `${server.url}/redirect`, downloadPath, userAgent: 'tardis-node-test', apiKey: 'secret' })

    assert.strictEqual(readFileSync(downloadPath, 'utf8'), 'same-origin data')
    assert.strictEqual(sockets.size, 1)
    assert.deepStrictEqual(authorizations, ['Bearer secret', 'Bearer secret'])
  } finally {
    rmSync(tempDir, { force: true, recursive: true })
    await server.close()
  }
})

test('destroys oversized or stalled 302 bodies without reusing or leaking sockets', { timeout: 10_000 }, async () => {
  const oversizedBody = Buffer.alloc(256 * 1024, 'x')
  const sourceSockets: unknown[] = []
  const targetAuthorizations: (string | undefined)[] = []
  const target = await startServer((request, response) => {
    targetAuthorizations.push(request.headers.authorization)
    response.writeHead(200).end(`ok:${request.url}`)
  })
  const source = await startServer((request, response) => {
    sourceSockets.push(request.socket)
    if (request.url === '/huge-cl') {
      response.writeHead(302, { Location: `${target.url}/huge-cl`, 'Content-Length': String(oversizedBody.length) })
      response.end(oversizedBody)
      return
    }
    if (request.url === '/stalled-chunked') {
      response.writeHead(302, { Location: `${target.url}/stalled-chunked`, 'Transfer-Encoding': 'chunked' })
      response.write('partial')
      return
    }
    response.writeHead(302, { Location: `${target.url}${request.url}` }).end()
  })
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'tardis-node-http-'))

  try {
    for (const [index, requestPath] of ['/huge-cl', '/after-huge', '/stalled-chunked', '/after-stalled'].entries()) {
      const downloadPath = path.join(tempDir, `large-${index}.bin`)
      await download({
        url: `${source.url}${requestPath}`,
        downloadPath,
        userAgent: 'tardis-node-test',
        apiKey: 'secret',
        attemptTimeoutMS: 200
      })
      assert.strictEqual(readFileSync(downloadPath, 'utf8'), `ok:${requestPath}`)
    }

    // Both destroyed redirect responses must drop their connections instead of returning them to the keep-alive pool.
    assert.ok(sourceSockets[0] !== sourceSockets[1], 'expected oversized redirect to drop its connection')
    assert.ok(sourceSockets[1] === sourceSockets[2], 'expected drained redirect to reuse its connection')
    assert.ok(sourceSockets[2] !== sourceSockets[3], 'expected stalled redirect to drop its connection')
    assert.deepStrictEqual(targetAuthorizations, [undefined, undefined, undefined, undefined])
  } finally {
    rmSync(tempDir, { force: true, recursive: true })
    await source.close()
    await target.close()
  }
})

test('stores zstd responses with the standard zst extension', async () => {
  const server = await startServer((_request, response) => {
    response.writeHead(200, { 'Content-Encoding': 'zstd' }).end('payload')
  })
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'tardis-node-http-'))
  const downloadPath = path.join(tempDir, 'slice.json')

  try {
    const result = await download({
      url: `${server.url}/data`,
      downloadPath,
      userAgent: 'tardis-node-test',
      apiKey: '',
      appendContentEncodingExtension: true
    })

    assert.strictEqual(result.downloadPath, `${downloadPath}.zst`)
    assert.strictEqual(readFileSync(result.downloadPath, 'utf8'), 'payload')
  } finally {
    rmSync(tempDir, { force: true, recursive: true })
    await server.close()
  }
})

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

test('retries a rate-limited download after its Retry-After delay', { timeout: 10_000 }, async () => {
  let requestsCount = 0
  const server = await startServer((_request, response) => {
    requestsCount++
    if (requestsCount === 1) {
      response.writeHead(429, { 'Retry-After': '1' }).end('rate limited')
      return
    }

    response.writeHead(200).end('data')
  })
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'tardis-node-http-'))
  const downloadPath = path.join(tempDir, 'data.bin')

  try {
    const waitsBefore = requestedWaits.length
    await download({ url: `${server.url}/data`, downloadPath, userAgent: 'tardis-node-test', apiKey: '' })

    assert.strictEqual(requestsCount, 2)
    const waits = requestedWaits.slice(waitsBefore)
    assert.ok(
      waits.some((delayMS) => delayMS >= 1000 && delayMS < 2000),
      `retries after Retry-After plus jitter, waited ${waits}`
    )
    assert.strictEqual(readFileSync(downloadPath, 'utf8'), 'data')
  } finally {
    rmSync(tempDir, { force: true, recursive: true })
    await server.close()
  }
})

test('fails a rate-limited download without retrying when Retry-After exceeds five minutes', { timeout: 10_000 }, async () => {
  let requestsCount = 0
  const server = await startServer((_request, response) => {
    requestsCount++
    response.writeHead(429, { 'Retry-After': '3600' }).end('transfer limit reached')
  })
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'tardis-node-http-'))

  try {
    await assert.rejects(
      download({ url: `${server.url}/data`, downloadPath: path.join(tempDir, 'data.bin'), userAgent: 'tardis-node-test', apiKey: '' }),
      (error) => error instanceof HttpError && error.status === 429 && error.responseText === 'transfer limit reached'
    )
    assert.strictEqual(requestsCount, 1)
  } finally {
    rmSync(tempDir, { force: true, recursive: true })
    await server.close()
  }
})

test('routes HTTP requests through the configured proxy', { timeout: 5000 }, async () => {
  let requestedUrl: string | undefined
  const proxy = await startServer((request, response) => {
    requestedUrl = request.url
    response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"proxied":true}')
  })
  const handyModuleUrl = pathToFileURL(path.resolve('dist/handy.js')).href
  const script = `import { getJSON } from ${JSON.stringify(handyModuleUrl)}; process.stdout.write(JSON.stringify(await getJSON('http://exchange.test/data')))`

  try {
    const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '--eval', script], {
      env: { ...process.env, HTTP_PROXY: proxy.url, HTTPS_PROXY: proxy.url, NO_PROXY: '' }
    })

    const result = JSON.parse(stdout)
    assert.strictEqual(requestedUrl, 'http://exchange.test/data')
    assert.strictEqual(result.statusCode, 200)
    assert.deepStrictEqual(result.data, { proxied: true })
  } finally {
    await proxy.close()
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

async function readBody(request: IncomingMessage) {
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString()
}
