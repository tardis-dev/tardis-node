import { closeIterator, isManagedRealTimeIterator, mergeRealTime } from './realtimeiterator.ts'

type Combinable = { localTimestamp: Date }
type Head = { index: number; message: Combinable }

type OffsetMS = number | ((message: Combinable) => number)
type IteratorPayload = AsyncIterableIterator<Combinable>[] | { stream: AsyncIterableIterator<Combinable>; offsetMS: OffsetMS }[]
const streamsWithOffsets = new WeakSet<AsyncIterableIterator<Combinable>>()

function canShiftTime(source: IteratorPayload[number]): boolean {
  if ('offsetMS' in source) return source.offsetMS !== 0 || streamsWithOffsets.has(source.stream)
  return streamsWithOffsets.has(source)
}

type CombinedMessage<T> = T extends AsyncIterableIterator<infer U>[]
  ? U
  : T extends { stream: AsyncIterableIterator<infer U> }[]
    ? U
    : never

async function nextHead(iterator: IteratorPayload[number], index: number): Promise<Head | undefined> {
  const result = await ('offsetMS' in iterator ? iterator.stream : iterator).next()
  if (result.done) {
    return
  }

  const message = result.value
  if ('offsetMS' in iterator) {
    const offsetMS = typeof iterator.offsetMS === 'function' ? iterator.offsetMS(message) : iterator.offsetMS
    if (offsetMS !== 0) {
      message.localTimestamp.setUTCMilliseconds(message.localTimestamp.getUTCMilliseconds() + offsetMS)
    }
  }

  return { index, message }
}

function earlier(a: Head, b: Head) {
  const left = a.message.localTimestamp
  const right = b.message.localTimestamp
  return (left.valueOf() - right.valueOf() || (left.μs || 0) - (right.μs || 0) || a.index - b.index) < 0
}

function siftDown(heap: Head[], parent: number) {
  const head = heap[parent]
  while (2 * parent + 1 < heap.length) {
    let child = 2 * parent + 1
    if (child + 1 < heap.length && earlier(heap[child + 1], heap[child])) {
      child++
    }
    if (!earlier(heap[child], head)) {
      break
    }
    heap[parent] = heap[child]
    parent = child
  }
  heap[parent] = head
}

function heapify(heap: Head[]) {
  for (let i = Math.floor(heap.length / 2) - 1; i >= 0; i--) {
    siftDown(heap, i)
  }
}

// combines multiple iterators from for example multiple exchanges
// works both for real-time and historical data
export function combine<T extends IteratorPayload>(...iteratorsPayload: T): AsyncIterableIterator<CombinedMessage<T>> {
  const iterators = iteratorsPayload.map((payload) => {
    if ('stream' in payload) {
      return payload.stream
    }
    return payload
  })
  if (isManagedRealTimeIterator(iterators[0])) {
    return mergeRealTime(iterators) as AsyncIterableIterator<CombinedMessage<T>>
  }

  const combined = combineHistorical(iteratorsPayload)
  if (iteratorsPayload.some(canShiftTime)) streamsWithOffsets.add(combined)
  return combined as AsyncIterableIterator<CombinedMessage<T>>
}

async function* combineHistorical(iterators: IteratorPayload) {
  try {
    const heap = (await Promise.all(iterators.map(nextHead))).filter((head) => head !== undefined)
    heapify(heap)

    while (heap.length > 0) {
      const { index, message } = heap[0]
      yield message

      // When a stream ends, fill its slot with the last active head.
      const source = iterators[index]
      const replacement = (await nextHead(source, index)) ?? heap.pop()!
      if (heap.length > 0) {
        heap[0] = replacement
        // Even a nested combine can shift a Date shared with another pending message.
        if (canShiftTime(source)) heapify(heap)
        else siftDown(heap, 0)
      }
    }
  } finally {
    await Promise.all(iterators.map((iterator) => closeIterator('stream' in iterator ? iterator.stream : iterator)))
  }
}
