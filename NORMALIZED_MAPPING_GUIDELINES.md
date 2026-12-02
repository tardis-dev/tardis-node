# Normalized Mapping Guidelines

Use this when implementing or reviewing `src/mappers/{exchange}.ts`. [ADD_NEW_EXCHANGE.md](ADD_NEW_EXCHANGE.md) describes the workflow. This document describes what normalized data means. [EXCHANGE_NUMERIC_FIELDS.md](EXCHANGE_NUMERIC_FIELDS.md) explains how to parse numbers.

These rules apply to new and modified mappers. Older untouched mappers may predate them, so verify recorded data before changing an existing mapper.

## General Rules

- Map a field only when the exchange field has the same meaning as the normalized field. Leave unclear fields unmapped until docs or captured messages confirm the meaning.
- Keep exchange identifiers without losing precision. Prefer strings when the exchange sends string ids.
- Use the exchange event time for `timestamp`. Fall back to `localTimestamp` only when the exchange sends no event time. Never replace `localTimestamp`.
- Skip messages whose event time is epoch 0 (`1970-01-01`) when the exchange sends them as placeholders for inactive symbols (for example Kraken and OKX).
- Do not add fallback fields, default values, sequence branches, or type coercion unless official docs, captured messages, or recorder output show that variant.
- If an exchange changes its raw API format over time, keep separate date-based mapper implementations, even when Tardis channel names stay the same. Do not mix old and new payload fields in one parser branch unless the same upstream API version documents both variants.
- Parse numeric fields as described in [EXCHANGE_NUMERIC_FIELDS.md](EXCHANGE_NUMERIC_FIELDS.md).
- When normalized output is built from several partial messages, follow the existing state helper patterns and let one payload type set the output timestamp. Other channels only update cached state, unless you deliberately choose them as output sources and validate their timestamp and field meaning.

## Filters

`getFilters(symbols)` receives an array; `[]` requests all symbols. Every returned filter has a `symbols` array, and `[]` there also means all symbols.

- `getFilters` lists channels; it does not choose instruments. Pass the requested symbols to every channel the normalizer reads, including side channels such as mark price, index, funding, or open interest. Do not filter requested symbols by instrument type: a spot symbol on a perpetual-only channel simply yields no data.
- Transform symbols only when a channel publishes the same instrument under a different identifier, such as an underlying index or a `MARK:` prefix. Use `symbols.map(...)` so `[]` stays `[]`.
- For a global channel that takes no symbols, such as Bitfinex liquidations, return `symbols: []`; the real-time feed subscribes globally.
- `canHandle` routes messages by channel, not by symbol pattern.
- `map` decides output. Let one channel that exists only for the relevant instruments emit the message. Other channels only update cached state.

Backpack derivative tickers are the reference implementation: `markPrice` emits; `ticker` and `openInterest` only update cached state.

## Type Semantics

- **Trades**: `side` is the taker side. `buy` means the taker bought; `sell` means the taker sold. Invert maker-side flags when needed. If a trade channel sends a recent-trades snapshot followed by updates, map only the updates, unless the exchange has no incremental trade channel.
- **Book changes**: `book_change` is L2 price-level data. `isSnapshot=true` means consumers drop the previous book state. `isSnapshot=false` means consumers apply absolute amounts per price level. `amount = 0` removes the level. Never emit a negative amount (`OrderBook` also treats `amount <= 0` as removal as a safety net).
- **Book tickers**: `book_ticker` comes from native top-of-book (BBO) feeds. Do not build `book_ticker` from a generic ticker just because it has bid and ask fields, unless API metadata and captured payloads show it is the intended top-of-book product. Quote sides follow [Quote Sides](#quote-sides).
- **Derivative tickers**: keep `lastPrice`, `openInterest`, `indexPrice`, `markPrice`, funding fields, and predicted funding fields aligned with the exchange meaning. `fundingTimestamp` is the time of the next funding event. If funding, mark, index, or open interest arrive at different update rates, check live or recorded data for stale values and timestamps that go backwards before deciding which messages emit.
- **Liquidations**: `side` is the liquidation side. `buy` means a short position was liquidated; `sell` means a long position was liquidated. Do not copy an exchange order side unless it has this meaning.
- **Option summaries**: prefer explicit instrument metadata, such as `indexAsset` or underlying asset fields, over parsing the symbol. Quote sides follow [Quote Sides](#quote-sides).

## Quote Sides

Each quote has two sides, bid and ask. Each side is one price-and-amount pair (`bidPrice` + `bidAmount` or `askPrice` + `askAmount` in `book_ticker`; `bestBidPrice` + `bestBidAmount` or `bestAskPrice` + `bestAskAmount` in `option_summary`).

- Emit both fields of a side, or leave both `undefined`.
- A side is present only when its amount is greater than `0` and its price is valid for the instrument:
  - single instruments (spot, futures, perpetuals, options): price greater than `0`;
  - spreads and combos: any finite price, because `0` and negative prices are real.
- A zero or negative amount means the side is absent, even when the price is not zero.
- Check bid and ask separately. On partial-update feeds, apply the update first, then check the side.
- Feeds with prices but no sizes (such as Polymarket `best_bid_ask`, where `0` means no bid and `1` means no ask): use the exchange's empty-side price to decide when a side is absent, and leave amounts `undefined`.
- Option summaries: emit `bestBidIV` only when the bid side is present and `bestAskIV` only when the ask side is present. `markIV` does not depend on either side. When quotes and IV arrive on separate channels (such as OKX), apply this check once quote state for the instrument is known.

## Book Snapshot Alignment

First find where the initial book snapshot comes from:

- Native snapshot plus deltas: map the exchange snapshot as `isSnapshot=true`, then map later deltas as `isSnapshot=false`.
- Snapshot-only feed, such as a full L2 book pushed again and again: map each full book message as `isSnapshot=true`.
- Delta feed with a separate snapshot channel, such as Binance `depthSnapshot` plus `depth`: `getFilters()` must request both channels and buffer deltas until the snapshot arrives. Apply the buffered deltas that are newer than the snapshot to its levels, and remove a level when a delta sets its amount to `0`. Then emit one snapshot with the snapshot message's `localTimestamp`, followed by later deltas. Do not emit buffered deltas as separate messages after the snapshot: their earlier `localTimestamp` would also break the time order of the output.
- Delta-only feed without a snapshot channel: do not mark a delta as a snapshot. Add a snapshot source first, or leave the channel out of normalized book changes.

For generated or REST-based snapshots, check the snapshot shape against recorder output and the exchange docs. Use the deepest documented snapshot level only after checking that the snapshot version still overlaps the buffered deltas and does not cause rate-limit or retry problems. Historical replay should not repeat the full sequence validation the recorder already did; keep client-side logic to the minimum needed to join the snapshot with later deltas.
