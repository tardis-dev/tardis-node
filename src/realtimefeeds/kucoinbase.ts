import { CircularBuffer, wait } from '../handy.ts'
import type { Filter } from '../types.ts'
import { RealTimeFeedBase, type Sequence } from './realtimefeed.ts'

export abstract class KucoinFeedBase extends RealTimeFeedBase {
  // Match the pending update buffers in both KuCoin book change mappers.
  private static readonly bookBufferSize = 2000

  private readonly bufferedSequences = new Map<string, CircularBuffer<Sequence>>()

  protected trackSnapshots(filters: Filter<string>[], channel: string) {
    this.bufferedSequences.clear()
    const symbols = filters.find((filter) => filter.channel === channel)?.symbols
    const snapshots = new Set(filters.find((filter) => filter.channel === channel + 'Snapshot')?.symbols)
    for (const symbol of symbols ?? []) {
      if (snapshots.has(symbol)) {
        this.bufferedSequences.set(symbol, new CircularBuffer<Sequence>(KucoinFeedBase.bookBufferSize))
      }
    }
  }

  protected override onMessage(message: any) {
    if (this.bufferedSequences.size === 0) return
    const update = this.getSequence(message)
    if (update) this.bufferedSequences.get(update.key)?.append(update)
  }

  protected async provideAlignedSnapshots(
    symbols: string[],
    maxAttempts: number,
    retryDelay: (attempt: number) => number,
    shouldCancel: () => boolean,
    request: (symbol: string) => Promise<{ data: { sequence: string | number | null } }>
  ) {
    this.debug('requesting manual snapshots for: %s', symbols)
    // Keep REST requests serial, but let each symbol wait for updates and retry independently.
    let requests: Promise<unknown> = Promise.resolve()
    const provideSnapshot = async (symbol: string) => {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const response = requests.then(() => (shouldCancel() ? undefined : request(symbol)))
        requests = response
        const snapshot = await response
        if (!snapshot || shouldCancel()) return

        const sequence = snapshot.data.sequence
        const updates = this.bufferedSequences.get(symbol)
        if (sequence != null && updates) {
          for (let elapsed = 0; elapsed < 10000 && updates.count === 0;) {
            const delay = elapsed < 3000 ? 100 : 1000
            await wait(delay)
            if (shouldCancel()) return
            elapsed += delay
          }
        }

        if (this.isSnapshotAligned(sequence, updates)) {
          this.manualSnapshotsBuffer.push(snapshot)
          this.bufferedSequences.delete(symbol)
          return
        }

        this.debug('rejecting %s snapshot sequence %s, attempt %d', symbol, sequence, attempt)
        if (attempt < maxAttempts) await wait(retryDelay(attempt))
      }
      throw new Error(`Could not align KuCoin depth snapshot for ${symbol}`)
    }

    await Promise.all(symbols.map(provideSnapshot))
    this.debug('requested manual snapshots successfully for: %s', symbols)
  }

  private isSnapshotAligned(sequence: string | number | null, updates?: CircularBuffer<Sequence>) {
    if (sequence == null) return false
    if (!updates || updates.count === 0) return true

    const snapshot = Number(sequence)
    const buffered = updates.items()
    // RealTimeFeedBase can deliver one more update before flushing the queued snapshot.
    if (updates.count === KucoinFeedBase.bookBufferSize) buffered.next()

    for (const update of buffered) {
      if (update.sequence > snapshot) return update.previousSequence === undefined || update.previousSequence <= snapshot
    }
    return true
  }
}
