import type { BookPriceLevel } from './types.ts'

const PAGE_CAPACITY = 64
const PAGE_MERGE_THRESHOLD = PAGE_CAPACITY >>> 2

export type PriceLevelPageView = {
  readonly prices: readonly number[]
  readonly amounts: readonly number[]
}

class PriceLevelPage {
  constructor(
    public readonly prices: number[] = [],
    public readonly amounts: number[] = []
  ) {}
}

export class PriceLevelTree {
  private _pages: PriceLevelPage[] = []
  private readonly _isAscending: boolean

  constructor(direction: 1 | -1) {
    this._isAscending = direction === 1
  }

  public first(): BookPriceLevel | undefined {
    if (this._pages.length === 0) {
      return undefined
    }
    const firstPage = this._pages[0]
    return { price: firstPage.prices[0], amount: firstPage.amounts[0] }
  }

  // NaN when the side is empty, so `bids.bestPrice >= asks.bestPrice` is false for an empty side
  public get bestPrice(): number {
    return this._pages.length > 0 ? this._pages[0].prices[0] : NaN
  }

  public get pages(): readonly PriceLevelPageView[] {
    return this._pages
  }

  public levels(): IterableIterator<BookPriceLevel> {
    return new PriceLevelIterator(this)
  }

  public replaceFromSnapshot(levels: readonly BookPriceLevel[]) {
    this._pages = []
    const count = levels.length
    if (count === 0) {
      return
    }

    // Snapshots arrive best-first (most exchanges) or worst-first (e.g. Polymarket); either loads in one pass.
    // Anything else (unsorted, duplicate, or zero-amount levels) falls back to per-level normalization, last value wins.
    const isAscending = this._isAscending
    const worstFirst = count > 1 && (isAscending ? levels[0].price > levels[1].price : levels[0].price < levels[1].price)
    const step = worstFirst ? -1 : 1
    let currentPage: PriceLevelPage | undefined
    let previousPrice = isAscending ? -Infinity : Infinity
    let loaded = 0

    for (let index = worstFirst ? count - 1 : 0; loaded < count; loaded++, index += step) {
      const { price, amount } = levels[index]
      const isStrictlyOrdered = isAscending ? price > previousPrice : price < previousPrice
      if (amount === 0 || isStrictlyOrdered === false) {
        break
      }
      previousPrice = price

      if (currentPage === undefined || currentPage.prices.length === PAGE_CAPACITY) {
        currentPage = new PriceLevelPage()
        this._pages.push(currentPage)
      }
      currentPage.prices.push(price)
      currentPage.amounts.push(amount)
    }

    if (loaded === count) {
      return
    }

    if (worstFirst) {
      // A partially loaded worst-first snapshot cannot preserve last-value-wins; replay from index 0.
      this._pages = []
      loaded = 0
    }

    for (let index = loaded; index < count; index++) {
      const level = levels[index]
      if (level.amount === 0) {
        this.remove(level.price)
      } else {
        this.upsert(level.price, level.amount)
      }
    }
  }

  public upsert(price: number, amount: number) {
    const pages = this._pages
    if (pages.length === 0) {
      const page = new PriceLevelPage()
      page.prices.push(price)
      page.amounts.push(amount)
      pages.push(page)
      return
    }

    const pageIndex = this._findPageIndex(price)
    const page = pages[pageIndex]
    const levelIndex = this._findLevelIndex(page, price)

    if (levelIndex < page.prices.length && page.prices[levelIndex] === price) {
      page.amounts[levelIndex] = amount
      return
    }

    if (page.prices.length < PAGE_CAPACITY) {
      insertIntoPage(page, levelIndex, price, amount)
      return
    }

    const rightPage = splitPage(page)
    pages.splice(pageIndex + 1, 0, rightPage)

    if (levelIndex <= page.prices.length) {
      insertIntoPage(page, levelIndex, price, amount)
    } else {
      insertIntoPage(rightPage, levelIndex - page.prices.length, price, amount)
    }
  }

  public remove(price: number) {
    const pages = this._pages
    if (pages.length === 0) {
      return
    }

    const pageIndex = this._findPageIndex(price)
    const page = pages[pageIndex]
    const levelIndex = this._findLevelIndex(page, price)

    if (levelIndex >= page.prices.length || page.prices[levelIndex] !== price) {
      return
    }

    removeFromPage(page, levelIndex)
    if (page.prices.length === 0) {
      pages.splice(pageIndex, 1)
    } else if (page.prices.length <= PAGE_MERGE_THRESHOLD) {
      this._mergePage(pageIndex)
    }
  }

  private _findPageIndex(price: number) {
    const pages = this._pages
    const pageCount = pages.length
    if (pageCount === 1) {
      return 0
    }

    const isAscending = this._isAscending
    const firstPagePrices = pages[0].prices
    const firstPageLastPrice = firstPagePrices[firstPagePrices.length - 1]
    if (isAscending ? price <= firstPageLastPrice : price >= firstPageLastPrice) {
      return 0
    }

    let low = 1
    let high = pageCount
    while (low < high) {
      const middle = (low + high) >>> 1
      const prices = pages[middle].prices
      const lastPrice = prices[prices.length - 1]
      if (isAscending ? lastPrice < price : lastPrice > price) {
        low = middle + 1
      } else {
        high = middle
      }
    }

    return low === pageCount ? low - 1 : low
  }

  private _findLevelIndex(page: PriceLevelPage, price: number) {
    const isAscending = this._isAscending
    const prices = page.prices
    let low = 0
    let high = prices.length

    while (low < high) {
      const middle = (low + high) >>> 1
      if (isAscending ? prices[middle] < price : prices[middle] > price) {
        low = middle + 1
      } else {
        high = middle
      }
    }

    return low
  }

  private _mergePage(pageIndex: number) {
    const pages = this._pages
    const page = pages[pageIndex]
    const previousPage = pageIndex > 0 ? pages[pageIndex - 1] : undefined
    const nextPage = pageIndex + 1 < pages.length ? pages[pageIndex + 1] : undefined
    const levelCount = page.prices.length
    const canMergePrevious = previousPage !== undefined && previousPage.prices.length + levelCount <= PAGE_CAPACITY
    const canMergeNext = nextPage !== undefined && levelCount + nextPage.prices.length <= PAGE_CAPACITY

    if (canMergePrevious && (!canMergeNext || previousPage!.prices.length <= nextPage!.prices.length)) {
      appendPage(previousPage!, page)
      pages.splice(pageIndex, 1)
    } else if (canMergeNext) {
      appendPage(page, nextPage!)
      pages.splice(pageIndex + 1, 1)
    }
  }
}

function splitPage(page: PriceLevelPage): PriceLevelPage {
  const splitIndex = PAGE_CAPACITY >>> 1
  const rightPage = new PriceLevelPage(page.prices.slice(splitIndex), page.amounts.slice(splitIndex))
  page.prices.length = splitIndex
  page.amounts.length = splitIndex
  return rightPage
}

function insertIntoPage(page: PriceLevelPage, insertIndex: number, price: number, amount: number) {
  const prices = page.prices
  const amounts = page.amounts
  for (let current = prices.length; current > insertIndex; current--) {
    prices[current] = prices[current - 1]
    amounts[current] = amounts[current - 1]
  }
  prices[insertIndex] = price
  amounts[insertIndex] = amount
}

function removeFromPage(page: PriceLevelPage, removeIndex: number) {
  const prices = page.prices
  const amounts = page.amounts
  const lastIndex = prices.length - 1
  for (let current = removeIndex; current < lastIndex; current++) {
    prices[current] = prices[current + 1]
    amounts[current] = amounts[current + 1]
  }
  prices.pop()
  amounts.pop()
}

function appendPage(target: PriceLevelPage, source: PriceLevelPage) {
  const sourcePrices = source.prices
  const sourceAmounts = source.amounts
  for (let sourceIndex = 0; sourceIndex < sourcePrices.length; sourceIndex++) {
    target.prices.push(sourcePrices[sourceIndex])
    target.amounts.push(sourceAmounts[sourceIndex])
  }
}

class PriceLevelIterator extends Iterator<BookPriceLevel> {
  private _tree: PriceLevelTree | undefined
  private _pages: readonly PriceLevelPageView[] | undefined
  private _pageIndex = 0
  private _levelIndex = 0

  constructor(tree: PriceLevelTree) {
    super()
    this._tree = tree
  }

  public next(): IteratorResult<BookPriceLevel, undefined> {
    let pages = this._pages
    if (pages === undefined) {
      if (this._tree === undefined) {
        return { value: undefined, done: true }
      }
      pages = this._tree.pages
      this._pages = pages
    }

    while (this._pageIndex < pages.length) {
      const page = pages[this._pageIndex]
      const levelIndex = this._levelIndex
      if (levelIndex < page.prices.length) {
        this._levelIndex = levelIndex + 1
        return { value: { price: page.prices[levelIndex], amount: page.amounts[levelIndex] }, done: false }
      }
      this._pageIndex++
      this._levelIndex = 0
    }

    this._pages = undefined
    this._tree = undefined
    return { value: undefined, done: true }
  }

  public return(value?: undefined): IteratorResult<BookPriceLevel, undefined> {
    this._pages = undefined
    this._tree = undefined
    return { value, done: true }
  }
}
