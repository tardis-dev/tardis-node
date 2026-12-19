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

  // Resets the computables of the restarted symbols that consume the restarted data type; `undefined` means all.
  reset({ exchange, symbols, dataType }: Disconnect) {
    const bySymbol = this._computables.get(exchange)
    if (bySymbol === undefined) {
      return
    }

    // Real-time disconnects carry the requested symbols, where `[]` means all.
    const resetSymbols = symbols?.length ? new Set(symbols.map((symbol) => symbol.toUpperCase())) : undefined
    for (const [key, entry] of bySymbol) {
      if (resetSymbols !== undefined && !resetSymbols.has(entry.symbol.toUpperCase())) {
        continue
      }
      if (dataType === undefined) {
        bySymbol.delete(key)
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
  return { symbol, computables, byDataType: createComputablesMap(computables) }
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
