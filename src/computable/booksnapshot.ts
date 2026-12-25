import { decimalPlaces } from '../handy.ts'
import { OnLevelRemovedCB, updateOrderBookTrees } from '../orderbook.ts'
import { PriceLevelTree } from '../priceleveltree.ts'
import { BookChange, BookPriceLevel, BookSnapshot, Optional } from '../types.ts'
import { Computable, ComputableFactory } from './computable.ts'
import { tradeBarFactories } from './tradebar.ts'

// group - all book snapshot computables of one symbol; they share one order book
// plan  - what a group has to produce; built once per compute() call and shared by every symbol's group
// spec  - one requested snapshot (one computeBookSnapshots call)
// view  - per-symbol state of a spec when a group has interval or grouped specs; stateless real-time views are shared in the plan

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

type RealtimeView = {
  readonly kind: 'realtime'
  readonly spec: UngroupedViewSpec
}

type IntervalView = {
  readonly kind: 'interval'
  readonly spec: UngroupedViewSpec
  bookChanged: boolean
  initialized: boolean
  lastUpdateTimestamp: Date
}

type GroupedView = {
  readonly kind: 'grouped'
  readonly spec: GroupedViewSpec
  bookChanged: boolean
  initialized: boolean
  lastUpdateTimestamp: Date
  bids: Optional<BookPriceLevel>[]
  asks: Optional<BookPriceLevel>[]
  // number of populated buckets in bids/asks; when equal to levelCount, the last bucket price is the side boundary
  bidCount: number
  askCount: number
  // re-aggregation was deferred until the interval bucket closes
  needsRefresh: boolean
}

type SnapshotView = RealtimeView | IntervalView | GroupedView
type StatefulView = IntervalView | GroupedView

type GroupPlan = {
  readonly specs: readonly ViewSpec[]
  readonly realtimeViews: readonly (RealtimeView | undefined)[] | undefined
  readonly maxUngroupedDepth: number
  readonly removeCrossedLevels: boolean
  readonly onCrossedLevelRemovedCallbacks: Iterable<OnLevelRemovedCB> | undefined
}

const DATE_MIN = new Date(-1)
const emptyBookLevel: Optional<BookPriceLevel> = Object.freeze({
  price: undefined,
  amount: undefined
})

const bookSnapshotOptions = new WeakMap<Function, BookSnapshotComputableOptions>()

export const computeBookSnapshots = ({
  name,
  depth,
  grouping,
  interval,
  removeCrossedLevels,
  onCrossedLevelRemoved
}: BookSnapshotComputableOptions): (() => Computable<BookSnapshot>) => {
  const snapshotOptions: BookSnapshotComputableOptions = {
    name,
    depth,
    grouping,
    interval,
    removeCrossedLevels,
    onCrossedLevelRemoved
  }
  const callbacks = Boolean(removeCrossedLevels) && onCrossedLevelRemoved !== undefined ? [onCrossedLevelRemoved] : undefined
  const plan = createGroupPlan([snapshotOptions], callbacks)
  const factory = () => new BookSnapshotGroup(plan)
  bookSnapshotOptions.set(factory, snapshotOptions)
  return factory
}

// Merges runs of computeBookSnapshots factories with the same removeCrossedLevels into one group factory.
// Built-in trade bars only consume 'trade' messages, so coalescing skips over them without changing output order;
// unknown custom factories still break a run because they may emit on 'book_change'.
export function coalesceBookSnapshotFactories(factories: readonly ComputableFactory<any>[]): ComputableFactory<any>[] {
  // Crossed-level callbacks are collected across the whole list and handed to the first removeCrossedLevels group,
  // so each distinct callback fires once per removed level even when the factories end up in several groups.
  let pendingCallbacks: Set<OnLevelRemovedCB> | undefined
  for (const factory of factories) {
    const options = bookSnapshotOptions.get(factory)
    if (Boolean(options?.removeCrossedLevels) && options?.onCrossedLevelRemoved !== undefined) {
      if (pendingCallbacks === undefined) {
        pendingCallbacks = new Set()
      }
      pendingCallbacks.add(options.onCrossedLevelRemoved)
    }
  }

  const coalescedFactories: ComputableFactory<any>[] = []
  let startIndex = 0

  while (startIndex < factories.length) {
    const firstOptions = bookSnapshotOptions.get(factories[startIndex])
    if (firstOptions === undefined) {
      coalescedFactories.push(factories[startIndex])
      startIndex++
      continue
    }

    const removeCrossedLevels = Boolean(firstOptions.removeCrossedLevels)
    const groupOptions: BookSnapshotComputableOptions[] = [firstOptions]
    const skippedTradeBars: ComputableFactory<any>[] = []
    let nextIndex = startIndex + 1

    while (nextIndex < factories.length) {
      const nextFactory = factories[nextIndex]
      const nextOptions = bookSnapshotOptions.get(nextFactory)
      if (nextOptions === undefined) {
        if (tradeBarFactories.has(nextFactory)) {
          skippedTradeBars.push(nextFactory)
          nextIndex++
          continue
        }
        break
      }
      if (Boolean(nextOptions.removeCrossedLevels) !== removeCrossedLevels) {
        break
      }
      groupOptions.push(nextOptions)
      nextIndex++
    }

    let groupCallbacks: Iterable<OnLevelRemovedCB> | undefined
    if (removeCrossedLevels && pendingCallbacks !== undefined) {
      groupCallbacks = pendingCallbacks
      pendingCallbacks = undefined
    }

    const plan = createGroupPlan(groupOptions, groupCallbacks)
    coalescedFactories.push(() => new BookSnapshotGroup(plan))
    for (const tradeBarFactory of skippedTradeBars) {
      coalescedFactories.push(tradeBarFactory)
    }
    startIndex = nextIndex
  }

  return coalescedFactories
}

function createGroupPlan(
  optionsList: readonly BookSnapshotComputableOptions[],
  onCrossedLevelRemovedCallbacks: Iterable<OnLevelRemovedCB> | undefined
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
      hasViews = true
    } else {
      specs.push({ ...base, grouping })
      if (base.levelCount > maxUngroupedDepth) {
        maxUngroupedDepth = base.levelCount
      }
      if (interval !== 0) {
        hasViews = true
      }
    }
  }

  // Share stateless real-time views across all symbols when mixed with interval/grouped specs.
  const realtimeViews = hasViews
    ? specs.map((spec): RealtimeView | undefined =>
        spec.grouping === undefined && spec.interval === 0 ? { kind: 'realtime', spec } : undefined
      )
    : undefined

  return {
    specs,
    realtimeViews,
    maxUngroupedDepth,
    removeCrossedLevels: Boolean(optionsList[0].removeCrossedLevels),
    onCrossedLevelRemovedCallbacks
  }
}

function createViews(plan: GroupPlan): SnapshotView[] | undefined {
  const realtimeViews = plan.realtimeViews
  if (realtimeViews === undefined) {
    return undefined
  }

  return plan.specs.map((spec, index): SnapshotView => {
    const realtimeView = realtimeViews[index]
    if (realtimeView !== undefined) {
      return realtimeView
    }
    if (spec.grouping !== undefined) {
      return {
        kind: 'grouped',
        spec,
        bookChanged: false,
        initialized: false,
        lastUpdateTimestamp: DATE_MIN,
        bids: createEmptyLevels(spec.levelCount),
        asks: createEmptyLevels(spec.levelCount),
        bidCount: 0,
        askCount: 0,
        needsRefresh: false
      }
    }
    return {
      kind: 'interval',
      spec,
      bookChanged: false,
      initialized: false,
      lastUpdateTimestamp: DATE_MIN
    }
  })
}

function hasChangeWithinBoundary(levels: readonly BookPriceLevel[], worstPrice: number, isAscending: boolean): boolean {
  for (const level of levels) {
    if (isAscending ? level.price <= worstPrice : level.price >= worstPrice) {
      return true
    }
  }
  return false
}

function materializeLevels(prices: number[], amounts: number[], activeCount: number, levelCount: number): Optional<BookPriceLevel>[] {
  const result = new Array<Optional<BookPriceLevel>>(levelCount)
  const populatedCount = activeCount < levelCount ? activeCount : levelCount
  for (let levelIndex = 0; levelIndex < populatedCount; levelIndex++) {
    result[levelIndex] = { price: prices[levelIndex], amount: amounts[levelIndex] }
  }
  for (let levelIndex = populatedCount; levelIndex < levelCount; levelIndex++) {
    result[levelIndex] = emptyBookLevel
  }
  return result
}

function getTimeBucket(timestamp: Date, interval: number) {
  return Math.floor(timestamp.valueOf() / interval)
}

// End of the view's current bucket when it has unpublished changes and this timestamp falls into a later bucket.
function getClosedBucketEnd(view: StatefulView, timestamp: Date): Date | undefined {
  if (view.bookChanged === false || view.initialized === false) {
    return undefined
  }

  const interval = view.spec.interval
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

function findGroupedSlotIndex(
  groupedLevels: readonly Optional<BookPriceLevel>[],
  activeCount: number,
  targetPrice: number,
  roundUp: boolean
): number {
  let low = 0
  let high = activeCount
  while (low < high) {
    const middle = (low + high) >>> 1
    const price = groupedLevels[middle].price!
    if (price === targetPrice) {
      return middle
    }
    if (roundUp ? price < targetPrice : price > targetPrice) {
      low = middle + 1
    } else {
      high = middle
    }
  }
  return -1
}

// Sums every raw level in `tree` that maps to `targetPrice` in exact tree order so floating-point results match a full scan bit for bit.
function sumGroupedBucket(
  tree: PriceLevelTree,
  targetPrice: number,
  grouping: number,
  precisionFactor: number,
  roundUp: boolean
): number | undefined {
  const pages = tree.pages
  const pageCount = pages.length
  if (pageCount === 0) {
    return undefined
  }

  let lowPage = 0
  let highPage = pageCount
  while (lowPage < highPage) {
    const middle = (lowPage + highPage) >>> 1
    const prices = pages[middle].prices
    const lastGrouped = getGroupedPrice(prices[prices.length - 1], grouping, precisionFactor, roundUp)
    if (roundUp ? lastGrouped < targetPrice : lastGrouped > targetPrice) {
      lowPage = middle + 1
    } else {
      highPage = middle
    }
  }

  if (lowPage === pageCount) {
    return undefined
  }

  let sum = 0
  let found = false

  const firstPage = pages[lowPage]
  const firstPrices = firstPage.prices
  const firstAmounts = firstPage.amounts
  const firstLen = firstPrices.length
  const firstStartGrouped = getGroupedPrice(firstPrices[0], grouping, precisionFactor, roundUp)
  const firstEndGrouped =
    firstLen === 1 ? firstStartGrouped : getGroupedPrice(firstPrices[firstLen - 1], grouping, precisionFactor, roundUp)

  if (firstStartGrouped === targetPrice && firstEndGrouped === targetPrice) {
    for (let i = 0; i < firstLen; i++) {
      sum += firstAmounts[i]
    }
    found = true
  } else {
    let low = 0
    let high = firstLen
    while (low < high) {
      const middle = (low + high) >>> 1
      const grouped = getGroupedPrice(firstPrices[middle], grouping, precisionFactor, roundUp)
      if (roundUp ? grouped < targetPrice : grouped > targetPrice) {
        low = middle + 1
      } else {
        high = middle
      }
    }

    if (firstEndGrouped === targetPrice) {
      for (let i = low; i < firstLen; i++) {
        sum += firstAmounts[i]
      }
      found = low < firstLen
    } else {
      for (let i = low; i < firstLen; i++) {
        if (getGroupedPrice(firstPrices[i], grouping, precisionFactor, roundUp) !== targetPrice) {
          return found ? sum : undefined
        }
        sum += firstAmounts[i]
        found = true
      }
      return found ? sum : undefined
    }
  }

  for (let pageIndex = lowPage + 1; pageIndex < pageCount; pageIndex++) {
    const page = pages[pageIndex]
    const prices = page.prices
    const amounts = page.amounts
    const len = prices.length
    const startGrouped = getGroupedPrice(prices[0], grouping, precisionFactor, roundUp)
    if (startGrouped !== targetPrice) {
      break
    }

    const endGrouped = len === 1 ? startGrouped : getGroupedPrice(prices[len - 1], grouping, precisionFactor, roundUp)
    if (endGrouped === targetPrice) {
      for (let i = 0; i < len; i++) {
        sum += amounts[i]
      }
      found = true
      continue
    }

    sum += amounts[0]
    found = true
    for (let i = 1; i < len; i++) {
      if (getGroupedPrice(prices[i], grouping, precisionFactor, roundUp) !== targetPrice) {
        return sum
      }
      sum += amounts[i]
    }
    return sum
  }

  return found ? sum : undefined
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

function buildSnapshot(
  bookChange: BookChange,
  spec: ViewSpec,
  bids: Optional<BookPriceLevel>[],
  asks: Optional<BookPriceLevel>[],
  timestamp: Date
): BookSnapshot {
  return {
    type: 'book_snapshot',
    symbol: bookChange.symbol,
    exchange: bookChange.exchange,
    name: spec.name,
    depth: spec.depth,
    interval: spec.interval,
    grouping: spec.grouping,
    bids,
    asks,
    timestamp,
    localTimestamp: bookChange.localTimestamp
  }
}

class BookSnapshotGroup implements Computable<BookSnapshot> {
  public readonly sourceDataTypes = ['book_change']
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
  // undefined when the group has only real-time ungrouped specs (zero per-symbol view allocations)
  private readonly _views: SnapshotView[] | undefined

  constructor(plan: GroupPlan) {
    this._plan = plan
    this._views = createViews(plan)
  }

  public *compute(bookChange: BookChange): IterableIterator<BookSnapshot> {
    if (bookChange.isSnapshot) {
      this._receivedInitialSnapshot = true
    } else if (this._receivedInitialSnapshot === false) {
      return
    }

    const plan = this._plan
    const views = this._views
    const timestamp = bookChange.timestamp

    const closedBucketSnapshots = views === undefined ? undefined : this._buildClosedBucketSnapshots(bookChange, views)
    // Emit view 0's closed-bucket snapshot before updating the book so non-throwing crossed-level callbacks see the same order as standalone views.
    if (closedBucketSnapshots !== undefined && closedBucketSnapshots[0] !== undefined) {
      yield closedBucketSnapshots[0]
      closedBucketSnapshots[0] = undefined
    }

    const crossedLevelsRemoved = updateOrderBookTrees(
      this._bidsTree,
      this._asksTree,
      bookChange,
      plan.removeCrossedLevels,
      plan.onCrossedLevelRemovedCallbacks
    )

    const maxDepth = plan.maxUngroupedDepth
    // index of the first top level that changed with this message; maxDepth when none did
    const firstChangedDepth = maxDepth > 0 ? this._syncTopLevels(bookChange, crossedLevelsRemoved, maxDepth) : maxDepth

    if (views === undefined) {
      if (firstChangedDepth === maxDepth) {
        return
      }
      for (const spec of plan.specs) {
        if (firstChangedDepth < spec.levelCount) {
          yield this._buildUngroupedSnapshot(bookChange, spec, timestamp)
        }
      }
      return
    }

    for (let viewIndex = 0; viewIndex < views.length; viewIndex++) {
      const view = views[viewIndex]
      if (view.kind === 'realtime') {
        if (firstChangedDepth < view.spec.levelCount) {
          yield this._buildUngroupedSnapshot(bookChange, view.spec, timestamp)
        }
        continue
      }

      const closedBucketSnapshot = closedBucketSnapshots === undefined ? undefined : closedBucketSnapshots[viewIndex]
      if (closedBucketSnapshot !== undefined) {
        yield closedBucketSnapshot
      }

      if (view.kind === 'grouped') {
        if (view.spec.interval !== 0 && view.bookChanged && view.initialized) {
          // The bucket is already marked changed, so re-aggregation can wait until it closes.
          view.needsRefresh = true
        } else {
          this._updateGroupedView(bookChange, view, crossedLevelsRemoved)
        }
      } else if (firstChangedDepth < view.spec.levelCount) {
        view.bookChanged = true
      }
      view.lastUpdateTimestamp = timestamp

      // real-time views publish every change; interval views publish their first snapshot at once
      // and later ones when a bucket closes (see _buildClosedBucketSnapshots)
      if (view.bookChanged && (view.spec.interval === 0 || view.initialized === false)) {
        const snapshot = this._buildViewSnapshot(bookChange, view, timestamp)
        view.bookChanged = false
        view.initialized = true
        yield snapshot
      }
    }
  }

  // Interval views whose bucket is closed by this message are snapshotted from the book as it was before the message,
  // then emitted in view order after the update so earlier specs stay ahead of later specs.
  private _buildClosedBucketSnapshots(bookChange: BookChange, views: SnapshotView[]): (BookSnapshot | undefined)[] | undefined {
    let closedBucketSnapshots: (BookSnapshot | undefined)[] | undefined

    for (let viewIndex = 0; viewIndex < views.length; viewIndex++) {
      const view = views[viewIndex]
      if (view.kind === 'realtime' || view.spec.interval === 0) {
        continue
      }
      const closedBucketEnd = getClosedBucketEnd(view, bookChange.timestamp)
      if (closedBucketEnd === undefined) {
        continue
      }

      if (view.kind === 'grouped' && view.needsRefresh) {
        this._updateGroupedView(bookChange, view, true)
      }
      if (closedBucketSnapshots === undefined) {
        closedBucketSnapshots = new Array(views.length)
      }
      closedBucketSnapshots[viewIndex] = this._buildViewSnapshot(bookChange, view, closedBucketEnd)
      view.bookChanged = false
    }

    return closedBucketSnapshots
  }

  private _syncTopLevels(bookChange: BookChange, forceFullScan: boolean, maxDepth: number): number {
    const fullScan = bookChange.isSnapshot || forceFullScan
    let firstChangedDepth = maxDepth

    if (
      fullScan ||
      (bookChange.bids.length > 0 && (this._bidsCount < maxDepth || hasChangeWithinBoundary(bookChange.bids, this._worstBidPrice, false)))
    ) {
      firstChangedDepth = this._syncSide(true, maxDepth)
    }
    if (
      fullScan ||
      (bookChange.asks.length > 0 && (this._asksCount < maxDepth || hasChangeWithinBoundary(bookChange.asks, this._worstAskPrice, true)))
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

  private _updateGroupedView(bookChange: BookChange, view: GroupedView, forceFullScan: boolean) {
    const updateBothSides = forceFullScan || bookChange.isSnapshot

    view.bidCount = this._updateGroupedSide(this._bidsTree, view.bids, view.bidCount, false, bookChange.bids, view, updateBothSides)
    view.askCount = this._updateGroupedSide(this._asksTree, view.asks, view.askCount, true, bookChange.asks, view, updateBothSides)
    view.needsRefresh = false
  }

  // Recomputes only touched existing grouped buckets when an incremental change stays within tracked buckets,
  // falling back to a full side scan whenever buckets are inserted, emptied, or grouping is non-positive/non-finite.
  private _updateGroupedSide(
    tree: PriceLevelTree,
    groupedLevels: Optional<BookPriceLevel>[],
    activeCount: number,
    roundUp: boolean,
    changes: readonly BookPriceLevel[],
    view: GroupedView,
    forceFullScan: boolean
  ): number {
    const spec = view.spec
    const levelCount = spec.levelCount
    if (levelCount === 0) {
      return 0
    }
    if (forceFullScan) {
      return this._aggregateSide(tree, groupedLevels, roundUp, view)
    }
    if (changes.length === 0) {
      return activeCount
    }

    const grouping = spec.grouping
    const precisionFactor = spec.groupingPrecisionFactor
    const boundary = activeCount === levelCount ? groupedLevels[levelCount - 1].price : undefined

    if (tree.pages.length <= 1 || Number.isFinite(grouping) === false || grouping <= 0) {
      return groupedSideMayHaveChanged(changes, boundary, spec, roundUp)
        ? this._aggregateSide(tree, groupedLevels, roundUp, view)
        : activeCount
    }

    let firstDirtySlot = -1
    let extraDirtySlots: number[] | undefined
    const maxDirtySlots = activeCount > 4 ? activeCount >>> 1 : activeCount

    for (let i = 0; i < changes.length; i++) {
      const groupedPrice = getGroupedPrice(changes[i].price, grouping, precisionFactor, roundUp)
      if (Number.isFinite(groupedPrice) === false) {
        return this._aggregateSide(tree, groupedLevels, roundUp, view)
      }
      if (boundary !== undefined && (roundUp ? groupedPrice > boundary : groupedPrice < boundary)) {
        continue
      }

      const slotIndex = findGroupedSlotIndex(groupedLevels, activeCount, groupedPrice, roundUp)
      if (slotIndex === -1) {
        return this._aggregateSide(tree, groupedLevels, roundUp, view)
      }

      if (firstDirtySlot === -1) {
        firstDirtySlot = slotIndex
      } else if (slotIndex !== firstDirtySlot) {
        if (extraDirtySlots === undefined) {
          extraDirtySlots = [slotIndex]
        } else if (extraDirtySlots.includes(slotIndex) === false) {
          extraDirtySlots.push(slotIndex)
        }
        if (1 + extraDirtySlots.length > maxDirtySlots) {
          return this._aggregateSide(tree, groupedLevels, roundUp, view)
        }
      }
    }

    if (firstDirtySlot === -1) {
      return activeCount
    }

    if (extraDirtySlots === undefined) {
      const existing = groupedLevels[firstDirtySlot]
      const newAmount = sumGroupedBucket(tree, existing.price!, grouping, precisionFactor, roundUp)
      if (newAmount === undefined || newAmount <= 0) {
        return this._aggregateSide(tree, groupedLevels, roundUp, view)
      }
      if (existing.amount !== newAmount) {
        groupedLevels[firstDirtySlot] = { price: existing.price, amount: newAmount }
        view.bookChanged = true
      }
      return activeCount
    }

    const newAmounts = new Array<number>(1 + extraDirtySlots.length)
    const firstAmount = sumGroupedBucket(tree, groupedLevels[firstDirtySlot].price!, grouping, precisionFactor, roundUp)
    if (firstAmount === undefined || firstAmount <= 0) {
      return this._aggregateSide(tree, groupedLevels, roundUp, view)
    }
    newAmounts[0] = firstAmount

    for (let i = 0; i < extraDirtySlots.length; i++) {
      const amount = sumGroupedBucket(tree, groupedLevels[extraDirtySlots[i]].price!, grouping, precisionFactor, roundUp)
      if (amount === undefined || amount <= 0) {
        return this._aggregateSide(tree, groupedLevels, roundUp, view)
      }
      newAmounts[i + 1] = amount
    }

    if (groupedLevels[firstDirtySlot].amount !== newAmounts[0]) {
      groupedLevels[firstDirtySlot] = { price: groupedLevels[firstDirtySlot].price, amount: newAmounts[0] }
      view.bookChanged = true
    }
    for (let i = 0; i < extraDirtySlots.length; i++) {
      const slotIndex = extraDirtySlots[i]
      if (groupedLevels[slotIndex].amount !== newAmounts[i + 1]) {
        groupedLevels[slotIndex] = { price: groupedLevels[slotIndex].price, amount: newAmounts[i + 1] }
        view.bookChanged = true
      }
    }
    return activeCount
  }

  // Re-aggregates one side into `groupedLevels`, marks the view changed when a level differs, and returns the populated bucket count.
  private _aggregateSide(tree: PriceLevelTree, groupedLevels: Optional<BookPriceLevel>[], roundUp: boolean, view: GroupedView): number {
    const spec = view.spec
    const levelCount = spec.levelCount
    if (levelCount === 0) {
      return 0
    }

    const grouping = spec.grouping
    const precisionFactor = spec.groupingPrecisionFactor
    const monotonic = Number.isFinite(grouping) && grouping > 0
    let currentGroupedPrice: number | undefined = undefined
    let aggregatedAmount = 0
    let currentDepth = 0

    for (const page of tree.pages) {
      const prices = page.prices
      const amounts = page.amounts
      const len = prices.length

      if (monotonic && len > 2) {
        const firstGrouped = getGroupedPrice(prices[0], grouping, precisionFactor, roundUp)
        const lastGrouped = getGroupedPrice(prices[len - 1], grouping, precisionFactor, roundUp)
        if (firstGrouped === lastGrouped) {
          if (currentGroupedPrice === undefined) {
            currentGroupedPrice = firstGrouped
          } else if (currentGroupedPrice !== firstGrouped) {
            const existing = groupedLevels[currentDepth]
            if (existing.amount !== aggregatedAmount || existing.price !== currentGroupedPrice) {
              groupedLevels[currentDepth] = { price: currentGroupedPrice, amount: aggregatedAmount }
              view.bookChanged = true
            }

            currentDepth++
            if (currentDepth === levelCount) {
              return currentDepth
            }

            currentGroupedPrice = firstGrouped
            aggregatedAmount = 0
          }

          for (let pageLevelIndex = 0; pageLevelIndex < len; pageLevelIndex++) {
            aggregatedAmount += amounts[pageLevelIndex]
          }
          continue
        }
      }

      for (let pageLevelIndex = 0; pageLevelIndex < len; pageLevelIndex++) {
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
            return currentDepth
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

    return currentDepth
  }

  private _buildUngroupedSnapshot(bookChange: BookChange, spec: ViewSpec, timestamp: Date): BookSnapshot {
    return buildSnapshot(
      bookChange,
      spec,
      materializeLevels(this._bidPrices, this._bidAmounts, this._bidsCount, spec.levelCount),
      materializeLevels(this._askPrices, this._askAmounts, this._asksCount, spec.levelCount),
      timestamp
    )
  }

  private _buildViewSnapshot(bookChange: BookChange, view: StatefulView, timestamp: Date): BookSnapshot {
    if (view.kind === 'interval') {
      return this._buildUngroupedSnapshot(bookChange, view.spec, timestamp)
    }

    return buildSnapshot(bookChange, view.spec, [...view.bids], [...view.asks], timestamp)
  }
}
