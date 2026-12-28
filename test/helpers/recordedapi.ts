import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'

const CACHE_DIR = path.join(homedir(), '.cache', 'tardis-api-test')
const downloads = new Map<string, Promise<Buffer>>()

// Answers data feed requests with responses of the real API, each downloaded once and then kept in ~/.cache/tardis-api-test. Asking the API
// every time fails once the address has used up its limit of downloads without an API key.
export async function startRecordedApi() {
  const server = createServer(async (request, response) => {
    try {
      const sliceSize = new URL(request.url!, 'http://localhost').searchParams.get('sliceSize') ?? '1'
      response.writeHead(200, { 'content-encoding': 'gzip', 'x-slice-size': sliceSize }).end(await getResponse(request.url!))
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

async function getResponse(url: string) {
  const file = path.join(CACHE_DIR, `${createHash('sha256').update(url).digest('hex')}.gz`)
  try {
    return await readFile(file)
  } catch {
    // Tests that run at once ask for the same minutes.
    const download = downloads.get(file) ?? downloadResponse(url, file)
    downloads.set(file, download)
    return download
  }
}

async function downloadResponse(url: string, file: string) {
  const answer = await fetch(`https://api.tardis.dev${url}`)
  if (answer.status !== 200) throw new Error(`${answer.status} ${await answer.text()}`)
  const body = gzipSync(Buffer.from(await answer.arrayBuffer()))
  await mkdir(CACHE_DIR, { recursive: true })
  await writeFile(`${file}.${process.pid}`, body)
  await rename(`${file}.${process.pid}`, file)
  return body
}
