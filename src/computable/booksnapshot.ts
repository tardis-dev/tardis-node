import { decimalPlaces } from '../handy.ts'
import { OnLevelRemovedCB, updateOrderBookTrees } from '../orderbook.ts'
import { PriceLevelTree } from '../priceleveltree.ts'
import { BookChange, BookPriceLevel, BookSnapshot, Optional } from '../types.ts'
import { Computable, ComputableFactory } from './computable.ts'

// group - all book snapshot computables of one symbol; they share one order book
// plan  - what a group has to produce; built once per compute() call and shared by every symbol's group
// spec  - one requested snapshot (one computeBookSnapshots call)
// view  - per-symbol state of a spec that needs any (interval or grouped); real-time ungrouped specs have none

type BookSnapshotComputableOptions = {
  name?: string
  depth: number
  grouping?: number
  interval: number
  removeCrossedLevels?: boolean
  onCrossedLevelRemoved?: OnLevelRemovedCB
}

type ViewSpecBase = {
  readonly name: string
  // as passed by the caller, echoed in every snapshot
  readonly depth: number
  // number of levels on each side of a snapshot
  readonly levelCount: number
  readonly interval: number
}

type UngroupedViewSpec = ViewSpecBase & { readonly grouping: undefined }
type GroupedViewSpec = ViewSpecBase & { readonly grouping: number; readonly groupingPrecisionFactor: number }
type ViewSpec = UngroupedViewSpec | GroupedViewSpec

type GroupPlan = {
  readonly specs: readonly ViewSpec[]
  readonly maxUngroupedDepth: number
  readonly hasViews: boolean
  readonly removeCrossedLevels: boolean
  readonly onCrossedLevelRemovedCallbacks: readonly OnLevelRemovedCB[] | undefined
}

type IntervalView = {
  bookChanged: boolean
  initialized: boolean
  lastUpdateTimestamp: Date
}

type GroupedView = IntervalView & {
  bids: Optional<BookPriceLevel>[]
  asks: Optional<BookPriceLevel>[]
  // worst grouped price of a full side; changes beyond it cannot affect the view
  bidBoundary: number | undefined
  askBoundary: number | undefined
  // re-aggregation was deferred until the interval bucket closes
  needsRefresh: boolean
}

const DATE_MIN = new Date(-1)
const emptyBookLevel: Optional<BookPriceLevel> = {
  price: undefined,
  amount: undefined
}

const bookSnapshotOptions = new WeakMap<Function, BookSnapshotComputableOptions>()

export const computeBookSnapshots = (options: BookSnapshotComputableOptions): (() => Computable<BookSnapshot>) => {
  const factory = () => {
    const callbacks =
      options.removeCrossedLevels === true && options.onCrossedLevelRemoved !== undefined ? [options.onCrossedLevelRemoved] : undefined
    return new BookSnapshotGroup(createGroupPlan([options], callbacks))
  }
  bookSnapshotOptions.set(factory, options)
  return factory
}

// Merges each run of adjacent computeBookSnapshots factories with the same removeCrossedLevels into one group factory.
// Only adjacent ones: a custom computable between two of them may also emit on book_change, and output order must hold.
export function coalesceBookSnapshotFactories(factories: readonly ComputableFactory<any>[]) {
  // Crossed-level callbacks are collected across the whole list and handed to the first removeCrossedLevels group,
  // so each distinct callback fires once per removed level even when the factories end up in several groups.
  let pendingCallbacks: Set<OnLevelRemovedCB> | undefined
  for (const factory of factories) {
    const options = bookSnapshotOptions.get(factory)
    if (options?.removeCrossedLevels === true && options.onCrossedLevelRemoved !== undefined) {
      if (pendingCallbacks === undefined) {
        pendingCallbacks = new Set()
      }
      pendingCallbacks.add(options.onCrossedLevelRemoved)
    }
  }

  const coalescedFactories: ComputableFactory<any>[] = []
  let lastGroupFactory: (() => BookSnapshotGroup) | undefined
  let startIndex = 0

  while (startIndex < factories.length) {
    const firstOptions = bookSnapshotOptions.get(factories[startIndex])
    if (firstOptions === undefined) {
      coalescedFactories.push(factories[startIndex])
      startIndex++
      continue
    }

    const removeCrossedLevels = firstOptions.removeCrossedLevels === true
    const groupOptions: BookSnapshotComputableOptions[] = [firstOptions]
    let nextIndex = startIndex + 1

    while (nextIndex < factories.length) {
      const nextOptions = bookSnapshotOptions.get(factories[nextIndex])
      if (nextOptions === undefined || (nextOptions.removeCrossedLevels === true) !== removeCrossedLevels) {
        break
      }
      groupOptions.push(nextOptions)
      nextIndex++
    }

    let groupCallbacks: readonly OnLevelRemovedCB[] | undefined
    if (removeCrossedLevels && pendingCallbacks !== undefined) {
      groupCallbacks = [...pendingCallbacks]
      pendingCallbacks = undefined
    }

    const plan = createGroupPlan(groupOptions, groupCallbacks)
    lastGroupFactory = () => new BookSnapshotGroup(plan)
    coalescedFactories.push(lastGroupFactory)
    startIndex = nextIndex
  }

  return {
    factories: coalescedFactories,
    // set when everything coalesced into one group, which lets compute() skip the per-symbol map of computables
    singleBookGroupFactory: coalescedFactories.length === 1 ? lastGroupFactory : undefined
  }
}

function createGroupPlan(
  optionsList: readonly BookSnapshotComputableOptions[],
  onCrossedLevelRemovedCallbacks: readonly OnLevelRemovedCB[] | undefined
): GroupPlan {
  const specs: ViewSpec[] = []
  let maxUngroupedDepth = 0
  let hasViews = false

  for (const { depth, name, interval, grouping } of optionsList) {
    const base = {
      name: name === undefined ? `book_snapshot_${depth}${grouping ? `_grouped${grouping}` : ''}_${interval}ms` : name,
      depth,
      // a fractional depth yields ceil(depth) levels, as a `for (i = 0; i < depth; i++)` loop would
      levelCount: Number.isFinite(depth) && depth > 0 ? Math.ceil(depth) : 0,
      interval
    }

    if (grouping !== undefined) {
      specs.push({ ...base, grouping, groupingPrecisionFactor: grouping ? Math.pow(10, decimalPlaces(grouping)) : NaN })
    } else {
      specs.push({ ...base, grouping })
      if (base.levelCount > maxUngroupedDepth) {
        maxUngroupedDepth = base.levelCount
      }
    }
    if (grouping !== undefined || interval !== 0) {
      hasViews = true
    }
  }

  return {
    specs,
    maxUngroupedDepth,
    hasViews,
    removeCrossedLevels: optionsList[0].removeCrossedLevels === true,
    onCrossedLevelRemovedCallbacks
  }
}

function hasBidWithinBoundary(levels: readonly BookPriceLevel[], worstBidPrice: number): boolean {
  for (const level of levels) {
    if (level.price >= worstBidPrice) {
      return true
    }
  }
  return false
}

function hasAskWithinBoundary(levels: readonly BookPriceLevel[], worstAskPrice: number): boolean {
  for (const level of levels) {
    if (level.price <= worstAskPrice) {
      return true
    }
  }
  return false
}

function materializeLevels(prices: number[], amounts: number[], activeCount: number, levelCount: number): Optional<BookPriceLevel>[] {
  if (levelCount === 1) {
    return [activeCount > 0 ? { price: prices[0], amount: amounts[0] } : { price: undefined, amount: undefined }]
  }

  const result = new Array<Optional<BookPriceLevel>>(levelCount)
  const populatedCount = activeCount < levelCount ? activeCount : levelCount
  for (let levelIndex = 0; levelIndex < populatedCount; levelIndex++) {
    result[levelIndex] = { price: prices[levelIndex], amount: amounts[levelIndex] }
  }
  for (let levelIndex = populatedCount; levelIndex < levelCount; levelIndex++) {
    result[levelIndex] = { price: undefined, amount: undefined }
  }
  return result
}

function getTimeBucket(timestamp: Date, interval: number) {
  return Math.floor(timestamp.valueOf() / interval)
}

// End of the view's current bucket when it has unpublished changes and this timestamp falls into a later bucket.
function getClosedBucketEnd(view: IntervalView, interval: number, timestamp: Date): Date | undefined {
  if (view.bookChanged === false || view.initialized === false) {
    return undefined
  }

  const currentBucket = getTimeBucket(view.lastUpdateTimestamp, interval)
  return getTimeBucket(timestamp, interval) > currentBucket ? new Date((currentBucket + 1) * interval) : undefined
}

function getGroupedPrice(price: number, grouping: number, precisionFactor: number, roundUp: boolean) {
  let step = Math.round(price / grouping)
  const groupedPrice = Math.round(step * grouping * precisionFactor) / precisionFactor
  if (roundUp ? groupedPrice < price : groupedPrice > price) {
    step += roundUp ? 1 : -1
    return Math.round(step * grouping * precisionFactor) / precisionFactor + 0
  }
  return groupedPrice + 0
}

function groupedSideMayHaveChanged(
  changes: readonly BookPriceLevel[],
  boundary: number | undefined,
  spec: GroupedViewSpec,
  roundUp: boolean
) {
  if (changes.length === 0) {
    return false
  }
  if (boundary === undefined) {
    return true
  }

  for (const level of changes) {
    const groupedPrice = getGroupedPrice(level.price, spec.grouping, spec.groupingPrecisionFactor, roundUp)
    if (roundUp ? groupedPrice <= boundary : groupedPrice >= boundary) {
      return true
    }
  }

  return false
}

function createEmptyLevels(levelCount: number): Optional<BookPriceLevel>[] {
  return new Array<Optional<BookPriceLevel>>(levelCount).fill(emptyBookLevel)
}

export class BookSnapshotGroup implements Computable<BookSnapshot> {
  private readonly _plan: GroupPlan
  private readonly _bidsTree = new PriceLevelTree(-1)
  private readonly _asksTree = new PriceLevelTree(1)
  // top maxUngroupedDepth levels of each side, shared by all ungrouped specs
  private readonly _bidPrices: number[] = []
  private readonly _bidAmounts: number[] = []
  private _bidsCount = 0
  private _worstBidPrice = -Infinity
  private readonly _askPrices: number[] = []
  private readonly _askAmounts: number[] = []
  private _asksCount = 0
  private _worstAskPrice = Infinity
  private _receivedInitialSnapshot = false
  private _needsFullResync = false
  // undefined when the group has only real-time ungrouped specs; otherwise indexed like plan.specs
  private readonly _views: (IntervalView | GroupedView | undefined)[] | undefined
  private _sourceDataTypes: string[] | undefined

  // Allocated on first read: compute() never reads it for a single-group setup, which saves an array per symbol.
  public get sourceDataTypes(): string[] {
    if (this._sourceDataTypes === undefined) {
      this._sourceDataTypes = ['book_change']
    }
    return this._sourceDataTypes
  }

  constructor(plan: GroupPlan) {
    this._plan = plan

    if (plan.hasViews) {
      this._views = plan.specs.map((spec) => {
        if (spec.grouping !== undefined) {
          const view: GroupedView = {
            bookChanged: false,
            initialized: false,
            lastUpdateTimestamp: DATE_MIN,
            bids: createEmptyLevels(spec.levelCount),
            asks: createEmptyLevels(spec.levelCount),
            bidBoundary: undefined,
            askBoundary: undefined,
            needsRefresh: false
          }
          return view
        }
        return spec.interval !== 0 ? { bookChanged: false, initialized: false, lastUpdateTimestamp: DATE_MIN } : undefined
      })
    }
  }

  public *compute(bookChange: BookChange): IterableIterator<BookSnapshot> {
    const snapshots: BookSnapshot[] = []
    try {
      this.computeInto(bookChange, snapshots)
    } finally {
      // snapshots built before a throwing onCrossedLevelRemoved callback are still emitted
      yield* snapshots
    }
  }

  // Same output as compute(), appended to `snapshots` instead of yielded.
  public computeInto(bookChange: BookChange, snapshots: BookSnapshot[]) {
    if (bookChange.isSnapshot) {
      this._receivedInitialSnapshot = true
    } else if (this._receivedInitialSnapshot === false) {
      return
    }

    const plan = this._plan
    const specs = plan.specs
    const views = this._views
    const timestamp = bookChange.timestamp

    const closedBucketSnapshots = views === undefined ? undefined : this._buildClosedBucketSnapshots(bookChange, views, snapshots)

    // stays set when a crossed-level callback throws, so the next message rescans the top levels
    const needsFullResync = this._needsFullResync
    this._needsFullResync = true
    const crossedLevelsRemoved = updateOrderBookTrees(
      this._bidsTree,
      this._asksTree,
      bookChange,
      plan.removeCrossedLevels,
      plan.onCrossedLevelRemovedCallbacks
    )
    this._needsFullResync = false

    const forceFullScan = crossedLevelsRemoved || needsFullResync
    const maxDepth = plan.maxUngroupedDepth
    // index of the first top level that changed with this message; maxDepth when none did
    const firstChangedDepth = maxDepth > 0 ? this._syncTopLevels(bookChange, forceFullScan, maxDepth) : maxDepth

    if (views === undefined && firstChangedDepth === maxDepth) {
      return
    }

    for (let viewIndex = 0; viewIndex < specs.length; viewIndex++) {
      const spec = specs[viewIndex]
      const view = views === undefined ? undefined : views[viewIndex]

      if (view === undefined) {
        if (firstChangedDepth < spec.levelCount) {
          snapshots.push(this._buildUngroupedSnapshot(bookChange, spec, timestamp))
        }
        continue
      }

      const closedBucketSnapshot = closedBucketSnapshots === undefined ? undefined : closedBucketSnapshots[viewIndex]
      if (closedBucketSnapshot !== undefined) {
        snapshots.push(closedBucketSnapshot)
      }

      if (spec.grouping !== undefined) {
        const groupedView = view as GroupedView
        if (spec.interval !== 0 && view.bookChanged && view.initialized) {
          // The bucket is already marked changed, so re-aggregation can wait until it closes.
          groupedView.needsRefresh = true
        } else {
          this._updateGroupedView(bookChange, spec, groupedView, forceFullScan)
        }
      } else if (firstChangedDepth < spec.levelCount) {
        view.bookChanged = true
      }
      view.lastUpdateTimestamp = timestamp

      // real-time views publish every change; interval views publish their first snapshot at once
      // and later ones when a bucket closes (see _buildClosedBucketSnapshots)
      if (view.bookChanged && (spec.interval === 0 || view.initialized === false)) {
        snapshots.push(this._buildViewSnapshot(bookChange, spec, view, timestamp))
        view.bookChanged = false
        view.initialized = true
      }
    }
  }

  // Interval views whose bucket is closed by this message are snapshotted from the book as it was before the message.
  // The first view's snapshot is emitted right away: nothing precedes it, and it survives a throwing
  // onCrossedLevelRemoved callback. The others are returned and emitted in view order after the book update.
  private _buildClosedBucketSnapshots(
    bookChange: BookChange,
    views: (IntervalView | GroupedView | undefined)[],
    snapshots: BookSnapshot[]
  ): (BookSnapshot | undefined)[] | undefined {
    const specs = this._plan.specs
    let closedBucketSnapshots: (BookSnapshot | undefined)[] | undefined

    for (let viewIndex = 0; viewIndex < specs.length; viewIndex++) {
      const spec = specs[viewIndex]
      const view = views[viewIndex]
      if (view === undefined || spec.interval === 0) {
        continue
      }
      const closedBucketEnd = getClosedBucketEnd(view, spec.interval, bookChange.timestamp)
      if (closedBucketEnd === undefined) {
        continue
      }

      if (spec.grouping !== undefined && (view as GroupedView).needsRefresh) {
        this._updateGroupedView(bookChange, spec, view as GroupedView, true)
      }
      const snapshot = this._buildViewSnapshot(bookChange, spec, view, closedBucketEnd)
      view.bookChanged = false

      if (viewIndex === 0) {
        snapshots.push(snapshot)
      } else {
        if (closedBucketSnapshots === undefined) {
          closedBucketSnapshots = new Array(specs.length)
        }
        closedBucketSnapshots[viewIndex] = snapshot
      }
    }

    return closedBucketSnapshots
  }

  private _syncTopLevels(bookChange: BookChange, forceFullScan: boolean, maxDepth: number): number {
    const fullScan = bookChange.isSnapshot || forceFullScan
    let firstChangedDepth = maxDepth

    if (
      fullScan ||
      (bookChange.bids.length > 0 && (this._bidsCount < maxDepth || hasBidWithinBoundary(bookChange.bids, this._worstBidPrice)))
    ) {
      firstChangedDepth = this._syncSide(true, maxDepth)
    }
    if (
      fullScan ||
      (bookChange.asks.length > 0 && (this._asksCount < maxDepth || hasAskWithinBoundary(bookChange.asks, this._worstAskPrice)))
    ) {
      const askChangedDepth = this._syncSide(false, maxDepth)
      if (askChangedDepth < firstChangedDepth) {
        firstChangedDepth = askChangedDepth
      }
    }

    return firstChangedDepth
  }

  // Copies the top maxDepth levels of one side from the tree and returns the index of the first one that changed.
  private _syncSide(isBidSide: boolean, maxDepth: number): number {
    const tree = isBidSide ? this._bidsTree : this._asksTree
    const prices = isBidSide ? this._bidPrices : this._askPrices
    const amounts = isBidSide ? this._bidAmounts : this._askAmounts
    const previousCount = isBidSide ? this._bidsCount : this._asksCount
    let depthIndex = 0
    let firstChangedDepth = maxDepth
    let lastPrice = isBidSide ? -Infinity : Infinity

    for (const page of tree.pages) {
      const remaining = maxDepth - depthIndex
      if (remaining <= 0) {
        break
      }
      const pagePrices = page.prices
      const pageAmounts = page.amounts
      const levelsToScan = pagePrices.length < remaining ? pagePrices.length : remaining
      for (let pageLevelIndex = 0; pageLevelIndex < levelsToScan; pageLevelIndex++, depthIndex++) {
        const price = pagePrices[pageLevelIndex]
        const amount = pageAmounts[pageLevelIndex]
        if (depthIndex >= previousCount || prices[depthIndex] !== price || amounts[depthIndex] !== amount) {
          if (depthIndex < firstChangedDepth) {
            firstChangedDepth = depthIndex
          }
          prices[depthIndex] = price
          amounts[depthIndex] = amount
        }
      }
      lastPrice = pagePrices[levelsToScan - 1]
    }

    if (depthIndex < previousCount && depthIndex < firstChangedDepth) {
      firstChangedDepth = depthIndex
    }

    // a change beyond the worst cached price of a full side cannot affect the top levels
    if (isBidSide) {
      this._bidsCount = depthIndex
      this._worstBidPrice = depthIndex === maxDepth ? lastPrice : -Infinity
    } else {
      this._asksCount = depthIndex
      this._worstAskPrice = depthIndex === maxDepth ? lastPrice : Infinity
    }

    return firstChangedDepth
  }

  private _updateGroupedView(bookChange: BookChange, spec: GroupedViewSpec, view: GroupedView, forceFullScan: boolean) {
    const updateBothSides = forceFullScan || bookChange.isSnapshot

    if (updateBothSides || groupedSideMayHaveChanged(bookChange.bids, view.bidBoundary, spec, false)) {
      view.bidBoundary = this._aggregateSide(this._bidsTree, view.bids, spec, false, view)
    }
    if (updateBothSides || groupedSideMayHaveChanged(bookChange.asks, view.askBoundary, spec, true)) {
      view.askBoundary = this._aggregateSide(this._asksTree, view.asks, spec, true, view)
    }
    view.needsRefresh = false
  }

  // Re-aggregates one side into `groupedLevels`, marks the view changed when a level differs, and returns the side's boundary.
  private _aggregateSide(
    tree: PriceLevelTree,
    groupedLevels: Optional<BookPriceLevel>[],
    spec: GroupedViewSpec,
    roundUp: boolean,
    view: GroupedView
  ) {
    const levelCount = spec.levelCount
    if (levelCount === 0) {
      return undefined
    }

    const grouping = spec.grouping
    const precisionFactor = spec.groupingPrecisionFactor
    let currentGroupedPrice: number | undefined = undefined
    let aggregatedAmount = 0
    let currentDepth = 0

    for (const page of tree.pages) {
      const prices = page.prices
      const amounts = page.amounts

      for (let pageLevelIndex = 0; pageLevelIndex < prices.length; pageLevelIndex++) {
        const groupedPrice = getGroupedPrice(prices[pageLevelIndex], grouping, precisionFactor, roundUp)

        if (currentGroupedPrice === undefined) {
          currentGroupedPrice = groupedPrice
        }

        if (currentGroupedPrice !== groupedPrice) {
          const existing = groupedLevels[currentDepth]
          if (existing.amount !== aggregatedAmount || existing.price !== currentGroupedPrice) {
            groupedLevels[currentDepth] = { price: currentGroupedPrice, amount: aggregatedAmount }
            view.bookChanged = true
          }

          currentDepth++
          if (currentDepth === levelCount) {
            return currentGroupedPrice
          }

          currentGroupedPrice = groupedPrice
          aggregatedAmount = 0
        }

        aggregatedAmount += amounts[pageLevelIndex]
      }
    }

    if (currentDepth < levelCount && aggregatedAmount > 0) {
      const existing = groupedLevels[currentDepth]
      if (existing.amount !== aggregatedAmount || existing.price !== currentGroupedPrice) {
        groupedLevels[currentDepth] = { price: currentGroupedPrice, amount: aggregatedAmount }
        view.bookChanged = true
      }
      currentDepth++
    }

    for (let depthIndex = currentDepth; depthIndex < levelCount; depthIndex++) {
      const existing = groupedLevels[depthIndex]
      if (existing.amount !== undefined || existing.price !== undefined) {
        groupedLevels[depthIndex] = emptyBookLevel
        view.bookChanged = true
      }
    }

    return currentDepth === levelCount ? currentGroupedPrice : undefined
  }

  private _buildUngroupedSnapshot(bookChange: BookChange, spec: ViewSpec, timestamp: Date): BookSnapshot {
    return {
      type: 'book_snapshot',
      symbol: bookChange.symbol,
      exchange: bookChange.exchange,
      name: spec.name,
      depth: spec.depth,
      interval: spec.interval,
      grouping: undefined,
      bids: materializeLevels(this._bidPrices, this._bidAmounts, this._bidsCount, spec.levelCount),
      asks: materializeLevels(this._askPrices, this._askAmounts, this._asksCount, spec.levelCount),
      timestamp,
      localTimestamp: bookChange.localTimestamp
    }
  }

  private _buildViewSnapshot(bookChange: BookChange, spec: ViewSpec, view: IntervalView | GroupedView, timestamp: Date): BookSnapshot {
    if (spec.grouping === undefined) {
      return this._buildUngroupedSnapshot(bookChange, spec, timestamp)
    }

    return {
      type: 'book_snapshot',
      symbol: bookChange.symbol,
      exchange: bookChange.exchange,
      name: spec.name,
      depth: spec.depth,
      interval: spec.interval,
      grouping: spec.grouping,
      bids: [...(view as GroupedView).bids],
      asks: [...(view as GroupedView).asks],
      timestamp,
      localTimestamp: bookChange.localTimestamp
    }
  }
}
