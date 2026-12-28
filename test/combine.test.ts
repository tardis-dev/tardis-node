import { describe, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { combine } from '../dist/index.js'
import { createManagedRealTimeIterator } from '../dist/realtimeiterator.js'
import { assert } from './assertions.ts'

describe('combine(...asyncIterators)', () => {
  test('should correctly combine iterables based on localTimestamp value', async (t) => {
    let iter1 = async function* () {
      yield { localTimestamp: new Date('2019-08-01T08:52:00.132Z') }
      yield { localTimestamp: new Date('2019-08-01T08:53:00.130Z') }
    }

    let iter2 = async function* () {
      yield { localTimestamp: new Date('2019-08-01T00:52:00.132Z') }
      yield { localTimestamp: new Date('2019-08-01T00:52:00.133Z') }
      yield { localTimestamp: new Date('2019-08-01T08:53:00.130Z') }
      yield { localTimestamp: new Date('2019-08-01T08:53:00.131Z') }
    }

    let combined = combine(iter1(), iter2())

    let bufferedMessages = []
    for await (const message of combined) {
      bufferedMessages.push(message)
    }

    t.assert.snapshot(bufferedMessages)

    iter1 = async function* () {
      yield { localTimestamp: new Date('2019-08-01T00:52:00.102Z') }
      yield { localTimestamp: new Date('2019-08-01T00:53:00.130Z') }
    }

    iter2 = async function* () {
      yield { localTimestamp: new Date('2019-08-01T00:52:00.132Z') }
      yield { localTimestamp: new Date('2019-08-01T00:52:00.133Z') }
      yield { localTimestamp: new Date('2019-08-01T08:53:00.130Z') }
      yield { localTimestamp: new Date('2019-08-01T08:53:00.131Z') }
      yield { localTimestamp: new Date('2019-08-02T08:53:00.131Z') }
    }

    combined = combine(iter1(), iter2())

    bufferedMessages = []
    for await (const message of combined) {
      bufferedMessages.push(message)
    }

    t.assert.snapshot(bufferedMessages)

    iter1 = async function* () {
      var localTimestamp = new Date('2019-08-01T00:52:00.102Z')
      localTimestamp.μs = 202
      yield { localTimestamp, name: 'iter1' }
    }

    iter2 = async function* () {
      var localTimestamp = new Date('2019-08-01T00:52:00.102Z')
      localTimestamp.μs = 102
      yield { localTimestamp, name: 'iter2' }
    }

    combined = combine(iter1(), iter2())

    bufferedMessages = []
    for await (const message of combined) {
      bufferedMessages.push(message)
    }

    t.assert.snapshot(bufferedMessages)
  })

  test('does not lose real-time messages when the consumer is slower than the sources', { timeout: 10_000 }, async () => {
    const messagesPerSource = 10_000
    const source = (name: string) =>
      createManagedRealTimeIterator(
        (async function* () {
          for (let sequence = 0; sequence < messagesPerSource; sequence++) {
            yield { name, sequence, localTimestamp: new Date(sequence) }
          }
        })(),
        () => {}
      )
    const nextSequence: Record<string, number> = { first: 0, second: 0 }

    for await (const { name, sequence } of combine(source('first'), source('second'))) {
      assert.strictEqual(sequence, nextSequence[name]++)
      if (sequence % 100 === 0) {
        await sleep(0)
      }
    }

    assert.deepStrictEqual(nextSequence, { first: messagesPerSource, second: messagesPerSource })
  })
})
