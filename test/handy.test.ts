import { test } from 'node:test'
import { assert } from './assertions.ts'
import { parseμs } from '../dist/handy.js'

test('preserves variable-width ISO fractions through microsecond precision', () => {
  const fractions = [
    ['', 0],
    ['.5', 0],
    ['.571', 0],
    ['.5711', 100],
    ['.57116', 160],
    ['.571160', 160],
    ['.571160789', 160],
    ['.000001', 1],
    ['.999999999', 999]
  ] as const

  for (const [fraction, microseconds] of fractions) {
    for (const offset of ['Z', '+02:00']) {
      const input = `2026-10-08T06:51:16${fraction}${offset}`
      assert.strictEqual(parseμs(input), microseconds, input)
    }
  }
})
