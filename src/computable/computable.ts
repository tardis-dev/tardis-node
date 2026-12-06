import { BookChange, BookSnapshot, Disconnect, Exchange, NormalizedData } from '../types.ts'
import { closeIterator, createManagedRealTimeIterator, isManagedRealTimeIterator } from '../realtimeiterator.ts'
import { BookSnapshotGroup, coalesceBookSnapshotFactories } from './booksnapshot.ts'

export type Computable<T extends NormalizedData> = {
  readonly sourceDataTypes: string[]
  compute(message: NormalizedData): IterableIterator<T>
}

export type ComputableFactory<T extends NormalizedData> = () => Computable<T>

// false for a group whose compute() was replaced by a custom factory; such a group must go through compute()
function usesBuiltInCompute(computable: Computable<any>): computable is BookSnapshotGroup {
  return computable instanceof BookSnapshotGroup && computable.compute === BookSnapshotGroup.prototype.compute
}

async function* _compute<T extends ComputableFactory<any>[], U extends NormalizedData | Disconnect>(
  messages: AsyncIterableIterator<U>,
  ...computables: T
): AsyncIterableIterator<T extends ComputableFactory<infer Z>[] ? (U extends Disconnect ? U | Z | Disconnect : U | Z) : never> {
  try {
    const computablesBySymbol = new Computables(coalesceBookSnapshotFactories(computables))
    const snapshotBatch: BookSnapshot[] = []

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

      if (matched instanceof BookSnapshotGroup) {
        // computeInto fills a reused array, which avoids one generator per book change
        try {
          matched.computeInto(normalizedMessage as BookChange, snapshotBatch)
        } finally {
          if (snapshotBatch.length > 0) {
            for (let batchIndex = 0; batchIndex < snapshotBatch.length; batchIndex++) {
              yield snapshotBatch[batchIndex] as any
            }
            snapshotBatch.length = 0
          }
        }
        continue
      }

      for (let computableIndex = 0; computableIndex < matched.length; computableIndex++) {
        const computable = matched[computableIndex]
        if (usesBuiltInCompute(computable)) {
          try {
            computable.computeInto(normalizedMessage as BookChange, snapshotBatch)
          } finally {
            if (snapshotBatch.length > 0) {
              for (let batchIndex = 0; batchIndex < snapshotBatch.length; batchIndex++) {
                yield snapshotBatch[batchIndex] as any
              }
              snapshotBatch.length = 0
            }
          }
        } else {
          for (const computedMessage of computable.compute(normalizedMessage)) {
            yield computedMessage
          }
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
  // per symbol: computables by source data type, or, when all factories coalesced into one
  // book snapshot group, the group itself (no per-symbol map or array; other message types skip the lookup)
  private readonly _computables = new Map<Exchange, Map<string, ComputablesByDataType | BookSnapshotGroup>>()
  private readonly _factories: ComputableFactory<any>[]
  private readonly _singleBookGroupFactory: (() => BookSnapshotGroup) | undefined

  constructor({ factories, singleBookGroupFactory }: ReturnType<typeof coalesceBookSnapshotFactories>) {
    this._factories = factories
    this._singleBookGroupFactory = singleBookGroupFactory
  }

  getMatched(message: NormalizedData): BookSnapshotGroup | Computable<any>[] | undefined {
    const singleBookGroupFactory = this._singleBookGroupFactory
    if (singleBookGroupFactory !== undefined && message.type !== 'book_change') {
      return undefined
    }

    const bySymbol = this._getExchangeMap(message.exchange)
    const symbolKey = message.name !== undefined ? `${message.symbol}:${message.name}` : message.symbol
    let entry = bySymbol.get(symbolKey)
    if (entry === undefined) {
      entry =
        singleBookGroupFactory !== undefined ? singleBookGroupFactory() : createComputablesMap(this._factories.map((factory) => factory()))
      bySymbol.set(symbolKey, entry)
    }

    return entry instanceof BookSnapshotGroup ? entry : entry[message.type]
  }

  reset(exchange: Exchange) {
    this._computables.delete(exchange)
  }

  private _getExchangeMap(exchange: Exchange) {
    let bySymbol = this._computables.get(exchange)
    if (bySymbol === undefined) {
      bySymbol = new Map()
      this._computables.set(exchange, bySymbol)
    }
    return bySymbol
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
