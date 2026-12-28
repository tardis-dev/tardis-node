import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http'
import { get } from 'node:https'
import type { AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import path from 'node:path'
import { buffer } from 'node:stream/consumers'
import { gunzipSync, zstdDecompressSync } from 'node:zlib'

const CACHE_DIR = path.join(homedir(), '.cache', 'tardis-api-test')

type ApiResponse = { status: number; headers: OutgoingHttpHeaders; body: string }

const downloads = new Map<string, Promise<ApiResponse>>()

// Answers data feed requests with unchanged responses of the real API, each downloaded once and then kept in ~/.cache/tardis-api-test.
// Asking the API every time fails once the address has used up its limit of downloads without an API key.
export async function startRecordedApi() {
  const server = createServer(async (request, response) => {
    try {
      const { status, headers, body } = await getResponse(request)
      response.writeHead(status, headers).end(Buffer.from(body, 'base64'))
    } catch (error) {
      response.writeHead(400).end(String(error))
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    close: () => server.close()
  }
}

async function getResponse({ url, headers }: IncomingMessage) {
  const encoding = String(headers['accept-encoding'])
  const file = path.join(CACHE_DIR, `${createHash('sha256').update(`${url} ${encoding}`).digest('hex')}.json`)
  try {
    return JSON.parse(await readFile(file, 'utf8')) as ApiResponse
  } catch {
    // Tests that run at once ask for the same minutes.
    const download = downloads.get(file) ?? downloadResponse(url!, encoding, file)
    downloads.set(file, download)
    return download
  }
}

async function downloadResponse(url: string, encoding: string, file: string) {
  const [answer] = (await once(get(`https://api.tardis.dev${url}`, { headers: { 'accept-encoding': encoding } }), 'response')) as [
    IncomingMessage
  ]
  const body = await buffer(answer)
  const headers = Object.fromEntries(
    ['content-type', 'content-encoding', 'x-slice-size', 'x-suggested-slice-size']
      .filter((name) => answer.headers[name] !== undefined)
      .map((name) => [name, answer.headers[name]])
  )
  const response = { status: answer.statusCode!, headers, body: body.toString('base64') }
  if (response.status !== 200) return response

  // Throws when the body is cut, so that it is not kept.
  if (headers['content-encoding'] === 'zstd') zstdDecompressSync(body)
  else gunzipSync(body)
  await mkdir(CACHE_DIR, { recursive: true })
  await writeFile(`${file}.${process.pid}`, JSON.stringify(response))
  await rename(`${file}.${process.pid}`, file)
  return response
}
