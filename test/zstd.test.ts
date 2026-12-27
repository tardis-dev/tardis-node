import { randomBytes } from 'node:crypto'
import { createReadStream, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream'
import { test } from 'node:test'
import { constants, zstdCompressSync } from 'node:zlib'
import { createZstdDecompressor } from '../dist/zstd.js'
import { assert } from './assertions.ts'

test('rejects a truncated zstd frame and a damaged later one', async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'tardis-node-zstd-'))
  const slicePath = path.join(tempDir, 'slice.json.zst')
  const frame = zstdCompressSync(randomBytes(300_000), { params: { [constants.ZSTD_c_checksumFlag]: 1 } })
  try {
    for (const prefix of [Buffer.alloc(0), zstdCompressSync('complete first frame')]) {
      writeFileSync(slicePath, Buffer.concat([prefix, frame.subarray(0, frame.length - 2)]))
      await assert.rejects(decompress(slicePath), { code: 'Z_BUF_ERROR' })
    }
    writeFileSync(slicePath, Buffer.concat([frame, Buffer.from([0]), frame.subarray(1)]))
    await assert.rejects(decompress(slicePath), { code: 'ERR_TRAILING_JUNK_AFTER_STREAM_END' })
  } finally {
    rmSync(tempDir, { force: true, recursive: true })
  }
})

async function decompress(path: string, chunkSize = 257) {
  const chunks = []
  const stream = pipeline(createReadStream(path, { highWaterMark: chunkSize }), createZstdDecompressor(chunkSize), () => {})
  for await (const chunk of stream) {
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
