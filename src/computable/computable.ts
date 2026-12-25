import { BookChange, Disconnect, Exchange, NormalizedData } from '../types.ts'
import { closeIterator, createManagedRealTimeIterator, isManagedRealTimeIterator } from '../realtimeiterator.ts'
import { BookSnapshotGroup, coalesceBookSnapshotFactories } from './booksnapshot.ts'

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
    const realtimeBatch: any[] = []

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

      for (let i = 0; i < matched.length; i++) {
        const computable = matched[i]
        if (computable instanceof BookSnapshotGroup) {
          if (
            computable.compute === BookSnapshotGroup.prototype.compute &&
            computable.computeRealtimeInto(normalizedMessage as BookChange, realtimeBatch)
          ) {
            for (let j = 0; j < realtimeBatch.length; j++) {
              yield realtimeBatch[j]
            }
            realtimeBatch.length = 0
            continue
          }
          for (const computedMessage of computable.compute(normalizedMessage as BookChange)) {
            yield computedMessage as any
          }
          continue
        }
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
  // Kept apart from the map key, which can carry the message name.
  readonly symbol: string
  readonly computables: Computable<any>[]
  readonly byDataType: ComputablesByDataType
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
      entry = createSymbolComputables(
        message.symbol,
        this._factories.map((factory) => factory())
      )
      bySymbol.set(symbolKey, entry)
    }

    return entry.byDataType[message.type]
  }

  reset({ exchange, symbols, dataType }: Disconnect) {
    // Without a data type every stream of the exchange restarted: an empty line, or a real-time reconnect.
    if (dataType === undefined) {
      this._computables.delete(exchange)
      return
    }

    const bySymbol = this._computables.get(exchange)
    if (bySymbol === undefined) {
      return
    }

    const resetSymbols = symbols && new Set(symbols.map((symbol) => symbol.toUpperCase()))
    for (const [key, entry] of bySymbol) {
      if (entry.byDataType[dataType] === undefined || (resetSymbols !== undefined && !resetSymbols.has(entry.symbol.toUpperCase()))) {
        continue
      }

      const computables = entry.computables.map((computable, index) =>
        computable.sourceDataTypes.includes(dataType) ? this._factories[index]() : computable
      )
      bySymbol.set(key, createSymbolComputables(entry.symbol, computables))
    }
  }
}

function createSymbolComputables(symbol: string, computables: Computable<any>[]): SymbolComputables {
  const byDataType: ComputablesByDataType = {}
  for (const computable of computables) {
    for (const dataType of computable.sourceDataTypes) {
      ;(byDataType[dataType] ??= []).push(computable)
    }
  }
  return { symbol, computables, byDataType }
}
