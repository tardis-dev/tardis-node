import { Disconnect, Exchange, NormalizedData } from '../types.ts'
import { closeIterator, createManagedRealTimeIterator, isManagedRealTimeIterator } from '../realtimeiterator.ts'
import { coalesceBookSnapshotFactories } from './booksnapshot.ts'

export type Computable<T extends NormalizedData> = {
  readonly sourceDataTypes: string[]
  compute(message: NormalizedData): IterableIterator<T>
}

export type ComputableFactory<T extends NormalizedData> = () => Computable<T>

async function* _compute<T extends ComputableFactory<any>[], U extends NormalizedData | Disconnect>(
  messages: AsyncIterableIterator<U>,
  ...computables: T
): AsyncIterableIterator<T extends ComputableFactory<infer Z>[] ? (U extends Disconnect ? U | Z | Disconnect : U | Z) : never> {
  try {
    const computablesBySymbol = new Computables(coalesceBookSnapshotFactories(computables))

    for await (const message of messages) {
      // always pass through source message
      yield message as any

      if (message.type === 'disconnect') {
        // reset all computables for given exchange if we've received disconnect for it
        computablesBySymbol.reset(message.exchange)
        continue
      }

      const normalizedMessage = message as NormalizedData
      const matched = computablesBySymbol.getMatched(normalizedMessage)
      if (matched === undefined) {
        continue
      }

      for (const computable of matched) {
        for (const computedMessage of computable.compute(normalizedMessage)) {
          yield computedMessage
        }
      }
    }
  } finally {
    await closeIterator(messages)
  }
}

export function compute<T extends ComputableFactory<any>[], U extends NormalizedData | Disconnect>(
  messages: AsyncIterableIterator<U>,
  ...computables: T
): AsyncIterableIterator<T extends ComputableFactory<infer Z>[] ? (U extends Disconnect ? U | Z | Disconnect : U | Z) : never> {
  const iterator = _compute(messages, ...computables)

  if (isManagedRealTimeIterator(messages)) {
    return createManagedRealTimeIterator(iterator, () => closeIterator(messages))
  }

  return iterator
}

type ComputablesByDataType = { [dataType: string]: Computable<any>[] }

class Computables {
  private readonly _computables = new Map<Exchange, Map<string, ComputablesByDataType>>()

  constructor(private readonly _factories: ComputableFactory<any>[]) {}

  getMatched(message: NormalizedData): Computable<any>[] | undefined {
    let bySymbol = this._computables.get(message.exchange)
    if (bySymbol === undefined) {
      bySymbol = new Map()
      this._computables.set(message.exchange, bySymbol)
    }

    const symbolKey = message.name !== undefined ? `${message.symbol}:${message.name}` : message.symbol
    let entry = bySymbol.get(symbolKey)
    if (entry === undefined) {
      entry = createComputablesMap(this._factories.map((factory) => factory()))
      bySymbol.set(symbolKey, entry)
    }

    return entry[message.type]
  }

  reset(exchange: Exchange) {
    this._computables.delete(exchange)
  }
}

function createComputablesMap(computables: Computable<any>[]) {
  return computables.reduce((acc, computable) => {
    computable.sourceDataTypes.forEach((dataType) => {
      const existing = acc[dataType]
      if (!existing) {
        acc[dataType] = [computable]
      } else {
        acc[dataType].push(computable)
      }
    })
    return acc
  }, {} as ComputablesByDataType)
}
