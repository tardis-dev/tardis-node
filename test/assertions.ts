import assert from 'node:assert/strict'
import path from 'node:path'
import { snapshot } from 'node:test'

export { assert }

const originalToISOString = Date.prototype.toISOString
const undefinedSnapshotValue = '__TARDIS_NODE_SNAPSHOT_UNDEFINED__'

snapshot.setDefaultSnapshotSerializers([
  // One line per message keeps a long output readable in a diff.
  (value) => (Array.isArray(value) ? value.map(snapshotLine).join('\n') : snapshotLine(value))
])

function snapshotLine(value: unknown) {
  return JSON.stringify(snapshotValue(value)).replaceAll(`"${undefinedSnapshotValue}"`, 'undefined')
}

snapshot.setResolveSnapshotPath((testFilePath) => {
  if (testFilePath === undefined) {
    throw new Error('Cannot resolve snapshot path without a test file path')
  }

  const testName = path.basename(testFilePath, '.ts')
  return path.join(process.cwd(), 'test', '__snapshots__', `${testName}.snapshot`)
})

function snapshotValue(value: unknown): unknown {
  if (value === undefined) {
    return undefinedSnapshotValue
  }

  if (value instanceof Date) {
    const isoTimestamp = originalToISOString.call(value)
    const microseconds = (value as Date & { μs?: number }).μs
    return microseconds === undefined ? isoTimestamp : isoTimestamp.slice(0, -1) + String(microseconds).padStart(3, '0') + 'Z'
  }

  if (Array.isArray(value)) {
    return value.map(snapshotValue)
  }

  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, snapshotValue(entry)]))
  }

  return value
}
