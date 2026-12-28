import { mock } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { isMainThread } from 'node:worker_threads'

// Preloaded into every test process, so reconnects and retries do not wait. Replay worker threads keep real waits.
if (isMainThread) {
  mock.module('../dist/wait.js', { exports: { abortableWait: () => setImmediate(), wait: () => setImmediate() } })
}
