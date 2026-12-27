import { describe, test } from 'node:test'
import { Readable } from 'stream'
import { assert } from './assertions.ts'
import { BinarySplitBatchStream } from '../dist/binarysplit.js'

async function collectLines(chunks: Buffer[]) {
  const batches: Buffer[][] = await Array.fromAsync(Readable.from(chunks).pipe(new BinarySplitBatchStream()))
  return batches.flat().map((line) => line.toString('utf8'))
}

describe('BinarySplitBatchStream', () => {
  test('preserves complete records, disconnect markers, and chunk boundaries', async () => {
    assert.deepStrictEqual(await collectLines([Buffer.from('alpha\nbeta\ngamma\n')]), ['alpha', 'beta', 'gamma'])
    assert.deepStrictEqual(await collectLines([Buffer.from('alpha\n\nbeta\n')]), ['alpha', '', 'beta'])
    assert.deepStrictEqual(await collectLines([Buffer.from('alp'), Buffer.from('ha\nbe'), Buffer.from('ta\ngam'), Buffer.from('ma\n')]), [
      'alpha',
      'beta',
      'gamma'
    ])
    assert.deepStrictEqual(await collectLines([Buffer.from('al'), Buffer.from('p'), Buffer.from('ha\nbeta\n')]), ['alpha', 'beta'])
    assert.deepStrictEqual(await collectLines([Buffer.from('alpha\n'), Buffer.from('\n'), Buffer.from('beta\n')]), ['alpha', '', 'beta'])
  })
})
