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

If a mapper rule skips messages, check what it drops on the first recorded days and on days with large price moves.

Check the trade side against the order book, not only against the exchange docs, which can be wrong or ambiguous. If exactly the traded size leaves the best ask, the taker bought. If it leaves the best bid, the taker sold. Run the same check on a market whose side is already known.

If a channel is intentionally state-only or should emit nothing for a message variant, validate the paired channel or later payload that should produce the normalized output. Record the symbol, time range, raw channel, normalized type, and any skipped live or replay checks in the PR notes.

## Validate numeric field semantics

1. Check the exchange docs for the exact channel and API version. Identify required fields, nullable fields, and placeholders.
2. Inspect raw live or recorded messages before conversion. Check whether the field is omitted or contains `null`, `""`, `0`, or `"0"`. Record cases absent from the sample as unobserved. Choose symbols and time windows likely to show the edge case.
   - For empty bid or ask sides, look at thinly traded symbols with shallow books.
   - For missing IV, look around option expiry.
3. Compare raw and normalized output for a typical value and the edge case. For cached fields, check what each message does to the previous value. Follow the [mapping rules](NORMALIZED_MAPPING_GUIDELINES.md#missing-zero-and-negative-values) and [parser guide](EXCHANGE_NUMERIC_FIELDS.md#choosing-a-parser).
