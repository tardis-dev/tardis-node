import type { BookPriceLevel } from './types.ts'

const PAGE_CAPACITY = 64
// snapshots fill pages to 3/4 so the first inserts after a snapshot do not split every page
const PAGE_SNAPSHOT_FILL = 48
const PAGE_MERGE_THRESHOLD = PAGE_CAPACITY >>> 2

export class PriceLevelPage {
  public readonly prices: number[] = []
  public readonly amounts: number[] = []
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

  public get pages(): readonly PriceLevelPage[] {
    return this._pages
  }

  public *levels(): IterableIterator<BookPriceLevel> {
    const pages = this._pages
    let pageIndex = 0
    let levelIndex = 0

    while (pageIndex < pages.length) {
      const page = pages[pageIndex]
      if (levelIndex < page.prices.length) {
        const level = { price: page.prices[levelIndex], amount: page.amounts[levelIndex] }
        levelIndex++
        yield level
      } else {
        pageIndex++
        levelIndex = 0
      }
    }
  }

  public replaceFromSnapshot(levels: readonly BookPriceLevel[]) {
    this._pages = []
    if (levels.length === 0) {
      return
    }

    // Bulk-load the strictly ordered non-zero prefix directly into pages, then normalize any remainder.
    const isAscending = this._isAscending
    let currentPage: PriceLevelPage | undefined
    let previousPrice = isAscending ? -Infinity : Infinity
    let index = 0

    for (; index < levels.length; index++) {
      const { price, amount } = levels[index]
      const isStrictlyOrdered = isAscending ? price > previousPrice : price < previousPrice
      if (amount === 0 || isStrictlyOrdered === false) {
        break
      }
      previousPrice = price

      if (currentPage === undefined || currentPage.prices.length === PAGE_SNAPSHOT_FILL) {
        currentPage = new PriceLevelPage()
        this._pages.push(currentPage)
      }
      currentPage.prices.push(price)
      currentPage.amounts.push(amount)
    }

    for (; index < levels.length; index++) {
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

    const firstPagePrices = pages[0].prices
    const firstPageLastPrice = firstPagePrices[firstPagePrices.length - 1]
    let low = 1
    let high = pageCount

    if (this._isAscending) {
      if (price <= firstPageLastPrice) {
        return 0
      }
      while (low < high) {
        const middle = (low + high) >>> 1
        const prices = pages[middle].prices
        if (prices[prices.length - 1] < price) {
          low = middle + 1
        } else {
          high = middle
        }
      }
    } else {
      if (price >= firstPageLastPrice) {
        return 0
      }
      while (low < high) {
        const middle = (low + high) >>> 1
        const prices = pages[middle].prices
        if (prices[prices.length - 1] > price) {
          low = middle + 1
        } else {
          high = middle
        }
      }
    }

    return low === pageCount ? low - 1 : low
  }

  private _findLevelIndex(page: PriceLevelPage, price: number) {
    const prices = page.prices
    let low = 0
    let high = prices.length

    if (this._isAscending) {
      while (low < high) {
        const middle = (low + high) >>> 1
        if (prices[middle] < price) {
          low = middle + 1
        } else {
          high = middle
        }
      }
    } else {
      while (low < high) {
        const middle = (low + high) >>> 1
        if (prices[middle] > price) {
          low = middle + 1
        } else {
          high = middle
        }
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
  const rightPage = new PriceLevelPage()
  const leftPrices = page.prices
  const leftAmounts = page.amounts

  for (let sourceIndex = splitIndex; sourceIndex < PAGE_CAPACITY; sourceIndex++) {
    rightPage.prices.push(leftPrices[sourceIndex])
    rightPage.amounts.push(leftAmounts[sourceIndex])
  }

  leftPrices.length = splitIndex
  leftAmounts.length = splitIndex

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
  sourcePrices.length = 0
  sourceAmounts.length = 0
}
