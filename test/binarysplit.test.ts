import { describe, test } from 'node:test'
import { Readable } from 'stream'
import { assert } from './assertions.ts'
import { BinarySplitBatchStream } from '../dist/binarysplit.js'

async function collectBatches(chunks: Buffer[]) {
  const batches: string[][] = []

  for await (const batch of Readable.from(chunks).pipe(new BinarySplitBatchStream()) as AsyncIterable<Buffer[]>) {
    batches.push(batch.map((line) => line.toString('utf8')))
  }

  return batches
}

async function collectLines(chunks: Buffer[]) {
  return (await collectBatches(chunks)).flat()
}

describe('BinarySplitBatchStream', () => {
  test('limits buffered decompression batches', () => {
    assert.strictEqual(new BinarySplitBatchStream().readableHighWaterMark, 2)
  })

  test('preserves complete records, disconnect markers, and chunk boundaries', async () => {
    assert.deepStrictEqual(await collectBatches([Buffer.from('alpha\nbeta\ngamma\n')]), [['alpha', 'beta', 'gamma']])
    assert.deepStrictEqual(await collectLines([Buffer.from('alpha\n\nbeta\n')]), ['alpha', '', 'beta'])
    assert.deepStrictEqual(await collectLines([Buffer.from('alp'), Buffer.from('ha\nbe'), Buffer.from('ta\ngam'), Buffer.from('ma\n')]), [
      'alpha',
      'beta',
      'gamma'
    ])
    assert.deepStrictEqual(await collectLines([Buffer.from('alpha\n'), Buffer.from('\n'), Buffer.from('beta\n')]), ['alpha', '', 'beta'])
  })

  test('drops final partial line when stream ends without trailing newline', async () => {
    assert.deepStrictEqual(await collectLines([Buffer.from('alpha\nbeta'), Buffer.from('\ngamma')]), ['alpha', 'beta'])
  })

  test('reassembles multi-megabyte lines split across hundreds of small chunks and handles empty chunks', async () => {
    const chunkSize = 16 * 1024
    const payload = Buffer.alloc(2 * 1024 * 1024, 97)
    for (let i = 0; i < payload.length; i += 4096) payload[i] = 65 + (i % 26)
    const chunks: Buffer[] = [Buffer.alloc(0)]
    for (let off = 0; off < payload.length; off += chunkSize) {
      chunks.push(payload.subarray(off, Math.min(off + chunkSize, payload.length)))
    }
    chunks.push(Buffer.from('\nsecond\n'))

    const lines = await collectLines(chunks)
    assert.strictEqual(lines.length, 2)
    assert.strictEqual(lines[0], payload.toString('utf8'))
    assert.strictEqual(lines[1], 'second')
  })

  test('propagates destroy error without emitting incomplete partial line', async () => {
    const splitter = new BinarySplitBatchStream()
    const emitted: string[] = []
    splitter.on('data', (batch: Buffer[]) => {
      for (const line of batch) emitted.push(line.toString('utf8'))
    })
    const errorPromise = new Promise<Error>((resolve) => splitter.once('error', resolve))
    const closePromise = new Promise<void>((resolve) => splitter.once('close', resolve))

    splitter.write(Buffer.from('complete\npartial-1'))
    splitter.write(Buffer.from('-partial-2'))
    splitter.destroy(new Error('connection dropped'))

    const err = await errorPromise
    await closePromise
    assert.strictEqual(err.message, 'connection dropped')
    assert.deepStrictEqual(emitted, ['complete'])
  })
})
