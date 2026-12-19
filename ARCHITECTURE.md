# Architecture

tardis-node provides a unified async iterator API for consuming cryptocurrency market data. Two primary modes: **replay** (historical) and **stream** (real-time), both sharing the same normalized data types and mapper infrastructure.

## Core Design

Every data source produces an `AsyncIterableIterator`. This applies uniformly to raw replay, raw streaming, normalized replay, normalized streaming, combined streams, and computed/derived data.

## Replay Pipeline

```
Main Thread                         Worker Thread
  │                                     │
  │── Start replay ──→                  │
  │                         Fetch data slice from API
  │                         Cache to disk (.gz/.zst file)
  │  ←── message (sliceKey, path, size) ──
  │                         Fetch next slice...
  │                                     │
  Read cached file from disk            │
  Decompress (gzip/zstd)                │
  Split by newlines into batches        │
  Parse JSON messages                   │
  Yield {localTimestamp, message}       │
```

Worker thread pre-fetches and caches slices while the main thread processes the current one. This keeps I/O and CPU pipelined. Normal replay fetches the first and last minute as one-minute requests, uses the returned suggested slice size for the middle of the range, and caches multi-minute responses as start-minute files with a `.size-{minutes}` suffix. One-minute cache paths keep the legacy filename. Zstandard responses always use the standard `.zst` suffix. Replay negotiates compression through `Accept-Encoding` and streams all concatenated Zstandard frames through Node.js's native decoder, rejecting truncated or invalid data.

`replay()` decodes one line batch at a time and still yields individual public messages in order. `replayNormalized()` consumes the same internal line batches directly, avoiding an intermediate per-message raw iterator while keeping mapper invocation lazy. This preserves async-iterator backpressure for built-in and custom normalizers while the stream's high-water mark keeps splitter read-ahead small.

### Historical disconnects

Recorded data marks a restart in two ways. An empty line restarts every stream of the feed. A timestamped line whose first field is `"tardisType":"disconnect"` restarts the streams in its `scope`: each entry names channels and, optionally, symbols (none means the whole channel), with the exchange-native names tardis-filters uses. tardis-filters returns the whole marker when any requested stream matches, so the client intersects it with what was requested.

Raw replay skips both by default. With `withDisconnects: true`, consecutive empty lines yield one `undefined` and a marker yields as an ordinary `{ localTimestamp, message }`, also with `skipDecoding`.

Normalized replay matches a marker against each active mapper's `getFilters(symbols)`, per scope entry and per filter: the entry names the filter's channel, and either side lists no symbols or they share one (Gemini symbols ignoring case, as in tardis-filters). A marker that names every channel of every active mapper without symbols acts as an empty line: all mappers are recreated and one `disconnect` without `symbols` or `dataType` is emitted, at the marker's time. Otherwise a matched mapper whose channels are all named without symbols is recreated, and any other matched mapper's optional `reset(symbols)` is called with the matched names (`undefined` for a whole channel). A mapper without `reset` keeps its state.

`Mapper.reset` only forgets what the mapper remembers about those symbols, so that for them it behaves as a freshly created mapper; the names are compared ignoring case (`SymbolStateMap` does this). Implement it only when that state would misread a restarted stream: ignore or mislabel its fresh snapshot, emit updates that must wait for it, or merge fresh partial fields with pre-gap ones. Derivative ticker mappers keep their per-field values on purpose: other channels do not resend theirs, and the restarted channel's first message overwrites its own fields.

With `withDisconnectMessages: true`, a marker yields one `disconnect` per matched mapper whose normalizer exposes a `dataType` (built-in normalizers do; a custom one sets `normalizer.dataType`), carrying that `dataType`, the matched exchange-native `symbols` (`undefined` means all) and the marker's `reason` when present. A `disconnect` without `dataType` means every stream of the exchange restarted: the empty line, a marker acting as one, or a real-time reconnect. `compute()` resets the whole exchange for it; with a `dataType` it resets only the computables whose `sourceDataTypes` include it and whose symbol matches, ignoring case.

## Real-time Streaming

`RealTimeFeedBase` manages WebSocket connections to exchanges. Handles connection lifecycle (connect, subscribe, validate, reconnect on failure). Exchange-specific feeds extend the base class with subscription formats and message handling. Breaking real-time iteration or calling its standard `return()` closes the underlying feeds before finishing iterator cleanup, including quiet feeds whose `next()` is still pending.

Sequence validation runs in `RealTimeFeedBase` before a message reaches `onMessage`, the output or the mappers. An exchange feed overrides `getSequence(message)` and returns a `Sequence` (`key`, `sequence`, `previousSequence`) for sequenced messages, or `undefined` for the rest; `previousSequence: undefined` marks a snapshot that starts a new chain. The base keeps the last `sequence` per `key` for the current connection: a repeated `sequence` is accepted, any other `previousSequence` mismatch throws `SequenceGapError` and reconnects like a connection error. `validateSequence: false` skips `getSequence` entirely.

`MultiConnectionRealTimeFeedBase` merges several connections and REST pollers of one exchange. A disconnect resets all normalized state, so when any connection drops, the feed closes all its connections and pollers, yields one disconnect and opens them again after the retry delay of the failed connection.

A feed subscribes everything the caller requested on one connection per exchange endpoint. It splits a subscription into several subscribe messages only where the exchange limits the arguments per message. Feeds do not open extra connections to spread symbols, balance load or keep quiet markets apart from active ones. The caller is responsible for requesting a set of symbols that fits the exchange's limits for one connection.

## Mapper System

Mappers transform raw exchange messages into normalized types (trades, book changes, tickers, liquidations, etc.). Each exchange defines its mapper registry next to its mapper classes in `src/mappers/{exchange}.ts`; `src/mappers/index.ts` aggregates those registries for the public normalizers.

Some exchanges have date-based mapper versioning through `mapper()` entries — different mapper implementations for different time periods when the exchange changed its API format.

## Key Abstractions

- **`combine()`** — Merges multiple async iterables into one. Historical streams are ordered by local timestamp. Real-time inputs must all be managed Tardis iterators from `stream()` or `streamNormalized()`, optionally passed through `compute()` or `combine()`; they are emitted as they arrive. Do not mix historical and real-time inputs.
- **`compute()`** — Wraps an async iterable and produces derived data (book snapshots, trade bars) via computables.
- **`OrderBook`** — Full limit order book reconstruction from incremental updates, using sorted price-level pages for efficient lookup, updates, and top-of-book iteration.

## Configuration

Exchange definitions and channel info in `src/consts.ts`. Mapper registries live in each exchange mapper file and are aggregated by `src/mappers/index.ts`; feed registrations live in `src/realtimefeeds/index.ts`.
