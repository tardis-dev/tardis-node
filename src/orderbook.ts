import { PriceLevelTree } from './priceleveltree.ts'
import { BookChange, BookPriceLevel } from './types.ts'

export type OnLevelRemovedCB = (
  bookChange: BookChange,
  bestBidBeforeRemoval: BookPriceLevel | undefined,
  bestBidAfterRemoval: BookPriceLevel | undefined,
  bestAskBeforeRemoval: BookPriceLevel | undefined,
  bestAskAfterRemoval: BookPriceLevel | undefined
) => void

export class OrderBook {
  private readonly _bids = new PriceLevelTree(-1)
  private readonly _asks = new PriceLevelTree(1)
  private readonly _removeCrossedLevels: boolean
  private _onCrossedLevelRemovedCallbacks: Set<OnLevelRemovedCB> | undefined

  private _receivedInitialSnapshot = false

  constructor({
    removeCrossedLevels,
    onCrossedLevelRemoved
  }: { removeCrossedLevels?: boolean; onCrossedLevelRemoved?: OnLevelRemovedCB } = {}) {
    this._removeCrossedLevels = Boolean(removeCrossedLevels)
    if (onCrossedLevelRemoved !== undefined) {
      this._onCrossedLevelRemovedCallbacks = new Set([onCrossedLevelRemoved])
    }
  }

  public addOnCrossedLevelRemovedCallback(callback: OnLevelRemovedCB) {
    if (this._onCrossedLevelRemovedCallbacks === undefined) {
      this._onCrossedLevelRemovedCallbacks = new Set()
    }
    this._onCrossedLevelRemovedCallbacks.add(callback)
  }

  public update(bookChange: BookChange) {
    if (bookChange.isSnapshot) {
      this._receivedInitialSnapshot = true
    } else if (this._receivedInitialSnapshot === false) {
      return
    }

    updateOrderBookTrees(this._bids, this._asks, bookChange, this._removeCrossedLevels, this._onCrossedLevelRemovedCallbacks)
  }

  public bestBid() {
    return this._bids.first()
  }

  public bestAsk() {
    return this._asks.first()
  }

  public bids(): IterableIterator<BookPriceLevel> {
    return this._bids.levels()
  }

  public asks(): IterableIterator<BookPriceLevel> {
    return this._asks.levels()
  }
}

// Shared by OrderBook and the book snapshot engine (not re-exported from index.ts).
// Callers skip book changes that arrive before the initial snapshot. Returns true when crossed levels were removed.
export function updateOrderBookTrees(
  bids: PriceLevelTree,
  asks: PriceLevelTree,
  bookChange: BookChange,
  removeCrossedLevels: boolean,
  onCrossedLevelRemovedCallbacks: Iterable<OnLevelRemovedCB> | undefined
): boolean {
  if (bookChange.isSnapshot) {
    asks.replaceFromSnapshot(bookChange.asks)
    bids.replaceFromSnapshot(bookChange.bids)
  } else {
    if (bookChange.asks.length > 0) {
      applyPriceLevelChanges(asks, bookChange.asks)
    }
    if (bookChange.bids.length > 0) {
      applyPriceLevelChanges(bids, bookChange.bids)
    }
  }

  // bestPrice is NaN for an empty side, which makes this comparison false
  if (removeCrossedLevels && bids.bestPrice >= asks.bestPrice) {
    removeCrossedLevelsFromBook(bids, asks, bookChange, onCrossedLevelRemovedCallbacks)
    return true
  }

  return false
}

function applyPriceLevelChanges(tree: PriceLevelTree, priceLevelChanges: readonly BookPriceLevel[]) {
  for (const priceLevel of priceLevelChanges) {
    if (priceLevel.amount === 0) {
      tree.remove(priceLevel.price)
    } else {
      tree.upsert(priceLevel.price, priceLevel.amount)
    }
  }
}

function removeCrossedLevelsFromBook(
  bids: PriceLevelTree,
  asks: PriceLevelTree,
  bookChange: BookChange,
  onCrossedLevelRemovedCallbacks: Iterable<OnLevelRemovedCB> | undefined
) {
  // if after update we have crossed order book (best bid >= best ask)
  // it most likely means that exchange has not published delete message for the other side of the book
  // more info:
  // https://www.reddit.com/r/KrakenSupport/comments/d1a4nx/websocket_orderbook_receiving_wrong_bid_price_for/
  // https://www.reddit.com/r/BitMEX/comments/8lbj9e/bidask_ledger_weirdness/
  // https://twitter.com/coinarb/status/931260529993170944
  //
  // decide from which side of the book we should remove level so book isn't crossed anymore:
  // if current book update updated "best ask" it means we should remove "best bid", and vice versa
  const bestAskPrice = asks.bestPrice
  const shouldRemoveBestBid = bookChange.asks.some((level) => level.price === bestAskPrice)

  while (bids.bestPrice >= asks.bestPrice) {
    const bestBidBefore = onCrossedLevelRemovedCallbacks !== undefined ? bids.first() : undefined
    const bestAskBefore = onCrossedLevelRemovedCallbacks !== undefined ? asks.first() : undefined

    if (shouldRemoveBestBid) {
      bids.remove(bids.bestPrice)
    } else {
      asks.remove(asks.bestPrice)
    }

    if (onCrossedLevelRemovedCallbacks !== undefined) {
      const bestBidAfter = bids.first()
      const bestAskAfter = asks.first()
      for (const callback of onCrossedLevelRemovedCallbacks) {
        callback(bookChange, bestBidBefore, bestBidAfter, bestAskBefore, bestAskAfter)
      }
    }
  }
}
