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
        computablesBySymbol.reset(message as Disconnect)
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

type SymbolComputables = {
  symbol: string
  instances: Computable<any>[]
  byType: ComputablesByDataType
}

class Computables {
  private readonly _computables = new Map<Exchange, Map<string, SymbolComputables>>()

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
      const instances = this._factories.map((factory) => factory())
      entry = { symbol: message.symbol, instances, byType: createComputablesMap(instances) }
      bySymbol.set(symbolKey, entry)
    }

    return entry.byType[message.type]
  }

  reset({ exchange, scope, symbols, dataTypes }: Disconnect) {
    if (scope === undefined || (symbols === undefined && dataTypes === undefined)) {
      this._computables.delete(exchange)
      return
    }

    const bySymbol = this._computables.get(exchange)
    if (!bySymbol) return

    // Keep the original symbol for named streams. Symbols themselves can contain ':'.
    const affected = symbols && new Set(symbols)
    for (const [key, entry] of bySymbol) {
      if (affected && !affected.has(entry.symbol)) continue
      if (dataTypes === undefined) {
        bySymbol.delete(key)
        continue
      }

      // One instance may consume several types. Replace it once, in every source list.
      let changed = false
      entry.instances.forEach((instance, index) => {
        if (instance.sourceDataTypes.some((type) => dataTypes.includes(type))) {
          entry.instances[index] = this._factories[index]()
          changed = true
        }
      })
      if (changed) entry.byType = createComputablesMap(entry.instances)
    }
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
