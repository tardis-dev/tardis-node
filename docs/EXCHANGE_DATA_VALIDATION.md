# Exchange Data Validation

Use this guide to validate changes to an exchange mapper, real-time feed, filter, or upstream API version against actual data in addition to mapper snapshots. Run the commands from the `tardis-node` directory.

## Validate live and replay output

Build the client first because `example.js` imports `dist/index.js`.

```bash
npm run build
```

Use `example.js` to check native and normalized output for at least one active symbol and each channel or normalized data type touched by the change. See [AGENTS.md](../AGENTS.md) for the manual replay script requirement.

```bash
node example.js stream <exchange> <symbol> <channel>
node example.js --normalized stream <exchange> <symbol> <data-type>
node example.js replay <exchange> <symbol> <channel> <from> <to>
node example.js --normalized replay <exchange> <symbol> <data-type> <from> <to>
```

These commands use the public API or the exchange's live WebSocket API. For local recorder → filters → API replay, use the workspace [Local End-to-End Development](../../README.md#local-end-to-end-development) workflow.

For new exchanges and changes affecting real-time streaming, verify that expected messages keep arriving for **at least five minutes** after subscriptions are active and any required initial snapshots have arrived. Use representative symbols from each affected instrument class. Check heartbeat handling and reconnect recovery when affected. For snapshot-plus-delta books, verify that normalized output starts with a fresh snapshot after reconnect.

For order book changes, confirm the initial `book_change` has `isSnapshot=true`, later deltas have `isSnapshot=false`, and the first snapshot synchronizes with the first deltas in real-time and replay. For trades, confirm whether the first message is incremental or a recent-trades backfill that should not be normalized. For other mapped types, confirm messages and required fields for the requested symbol.

If a channel is intentionally state-only or should emit nothing for a message variant, validate the paired channel or later payload that should produce the normalized output. Record the symbol, time range, raw channel, normalized type, and any skipped live or replay checks in the PR notes.

## Validate numeric field semantics

1. Read the exchange docs for the exact channel and API version. Identify which fields it declares required or nullable and what it says about zero or other placeholders. A TypeScript type records that contract. It cannot confirm what arrived on the wire.
2. Inspect raw messages before numeric conversion. JSON can omit a field or send `null`, `""`, `0`, or `"0"`. Reading an omitted field in JavaScript gives `undefined`. Pick data where the suspected case can occur, such as a recorded option expiry for missing implied volatility or the old API period for a historical mapper. One payload establishes that a variant occurs. If it is absent from the sample, record it as unobserved in that sample.
3. Decide what the value means in that message and compare the raw payload with normalized output. Include an ordinary value and the edge case. For cached fields, validate the sequence of messages and check whether each one updates, preserves, or clears the previous value. Use the [mapping rules](../NORMALIZED_MAPPING_GUIDELINES.md#missing-zero-and-negative-values) and [parser guide](../EXCHANGE_NUMERIC_FIELDS.md#choosing-a-parser) to implement the verified behavior.

For example, HTX can send `estimated_rate: null`. Replay a valid predicted funding rate followed by `null` and check that `null` preserves the previous rate. Then send `"0"` and check that zero replaces it. The distinction matters because `Number(null)` and `Number("0")` both produce `0`.
