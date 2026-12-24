import { describe, test } from 'node:test'
import { normalizeLiquidations } from '../dist/index.js'
import type { Exchange } from '../dist/index.js'
import { getMessageParser } from '../dist/parsemessage.js'
import { assert } from './assertions.ts'

// Messages recorded by Tardis, without the fields that the mappers do not read.
// Each line starts with the local timestamp, and numbers keep the digits sent by the exchange.
function mapRecorded(normalize: any, exchange: Exchange, lines: string[], fields: string[]) {
  const parse = getMessageParser(exchange)
  const mapper = normalize(exchange, new Date(lines[0].slice(0, 24)))
  const mapped = []
  for (const line of lines) {
    const separator = line.indexOf(' ')
    const localTimestamp = new Date(line.slice(0, separator))
    const message = parse(line.slice(separator + 1))
    if (mapper.canHandle(message)) {
      mapped.push(...(mapper.map(message, localTimestamp) ?? []))
    }
  }
  return mapped.map((message: any) => fields.map((field) => message[field]))
}

describe('recorded liquidations', () => {
  test('OKX 2021 responses report each row once, with equal rows of one response kept', () => {
    const axs = [
      '2021-10-01T18:10:55.369Z {"table":"swap/liquidation","generated":true,"data":[{"instrument_id":"AXS-USDT-SWAP","price":"98.464","size":"700","type":"4","loss":"0","created_at":"2021-10-01T18:10:25.000Z"}]}',
      '2021-10-01T18:11:56.062Z {"table":"swap/liquidation","generated":true,"data":[{"instrument_id":"AXS-USDT-SWAP","price":"98.464","size":"700","type":"4","loss":"0","created_at":"2021-10-01T18:10:25.000Z"},{"instrument_id":"AXS-USDT-SWAP","price":"99.436","size":"4","type":"4","loss":"0","created_at":"2021-10-01T18:10:27.000Z"}]}'
    ]
    const eth =
      '2021-11-01T02:26:31.278Z {"table":"swap/liquidation","generated":true,"data":[{"instrument_id":"ETH-USDT-SWAP","size":"1","created_at":"2021-11-01T02:23:34.000Z","loss":"0","price":"4206.32","type":"3"},{"instrument_id":"ETH-USDT-SWAP","size":"1","created_at":"2021-11-01T02:23:34.000Z","loss":"0","price":"4206.32","type":"3"}]}'
    assert.deepStrictEqual(mapRecorded(normalizeLiquidations, 'okex-swap', axs, ['price', 'amount']), [
      [98.464, 700],
      [99.436, 4]
    ])
    assert.deepStrictEqual(mapRecorded(normalizeLiquidations, 'okex-swap', [eth], ['price', 'amount']), [
      [4206.32, 1],
      [4206.32, 1]
    ])
  })
})
