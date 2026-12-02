import { getOptions } from './options.ts'
import type { SymbolType } from './exchangedetails.ts'
import type { Exchange } from './types.ts'
import { getJSON } from './handy.ts'

export async function getInstrumentInfo(exchange: Exchange): Promise<InstrumentInfo[]>
export async function getInstrumentInfo(exchange: Exchange | Exchange[], filter: InstrumentInfoFilter): Promise<InstrumentInfo[]>
export async function getInstrumentInfo(exchange: Exchange, symbol: string): Promise<InstrumentInfo>

export async function getInstrumentInfo(exchange: Exchange | Exchange[], filterOrSymbol?: InstrumentInfoFilter | string) {
  if (Array.isArray(exchange)) {
    const exchanges = exchange
    const results = await Promise.all(exchanges.map((e) => getInstrumentInfoForExchange(e, filterOrSymbol)))

    return results.flat()
  } else {
    return getInstrumentInfoForExchange(exchange, filterOrSymbol)
  }
}

async function getInstrumentInfoForExchange(exchange: Exchange, filterOrSymbol?: InstrumentInfoFilter | string) {
  const options = getOptions()

  let url = `${options.endpoint}/instruments/${exchange}`
  if (typeof filterOrSymbol === 'string') {
    url += `/${encodeURIComponent(filterOrSymbol)}`
  } else if (typeof filterOrSymbol === 'object') {
    url += `?filter=${encodeURIComponent(JSON.stringify(filterOrSymbol))}`
  }

  try {
    const { data } = await getJSON(url, {
      headers: { Authorization: `Bearer ${options.apiKey}` }
    })

    return data
  } catch (e: any) {
    // expose 400 error message from server
    if (e.response?.statusCode === 400) {
      let err: { code: Number; message: string }
      try {
        err = JSON.parse(e.response.body)
      } catch {
        throw e
      }

      throw err ? new Error(`${err.message} (${err.code})`) : e
    } else {
      throw e
    }
  }
}

export async function findInstrumentSymbols(
  exchanges: Exchange[],
  filter: InstrumentInfoFilter,
  selector: InstrumentSymbolSelector = 'id'
): Promise<InstrumentSymbols[]> {
  if (selector !== 'id' && selector !== 'datasetId') {
    throw new Error("Invalid selector. Supported values are 'id' and 'datasetId'.")
  }

  return await Promise.all(
    exchanges.map(async (exchange) => {
      const instruments = (await getInstrumentInfoForExchange(exchange, filter)) as InstrumentInfo[]

      return {
        exchange,
        symbols:
          selector === 'datasetId'
            ? instruments.flatMap((instrument) => instrument.datasetId ?? [])
            : instruments.map((instrument) => instrument.id)
      }
    })
  )
}

export type InstrumentSymbolSelector = 'id' | 'datasetId'

export type InstrumentSymbols = {
  exchange: Exchange
  symbols: string[]
}

export type InstrumentInfoFilter = {
  baseCurrency?: string | string[]
  quoteCurrency?: string | string[]
  type?: SymbolType | SymbolType[]
  contractType?: ContractType | ContractType[]
  underlyingType?: UnderlyingType | UnderlyingType[]
  active?: boolean
  availableSince?: string
  availableTo?: string
}

export type ContractType =
  | 'move'
  | 'linear_future'
  | 'inverse_future'
  | 'quanto_future'
  | 'linear_perpetual'
  | 'inverse_perpetual'
  | 'quanto_perpetual'
  | 'put_option'
  | 'call_option'
  | 'turbo_put_option'
  | 'turbo_call_option'
  | 'spread'
  | 'interest_rate_swap'
  | 'repo'
  | 'index'
  | 'linear_xperp'
  | 'inverse_xperp'
  | 'binary_put_option'
  | 'binary_call_option'

export type UnderlyingType = 'native' | 'equity' | 'commodity' | 'fixed_income' | 'fx' | 'index' | 'pre_market'

export interface InstrumentInfo {
  /** symbol id */
  id: string
  /** dataset symbol id, present after the symbol appears in exported dataset metadata */
  datasetId?: string
  /** exchange id */
  exchange: string
  /** normalized, so for example bitmex XBTUSD has base currency set to BTC not XBT */
  baseCurrency: string
  /** normalized, so for example bitfinex BTCUST has quote currency set to USDT, not UST */
  quoteCurrency: string
  type: SymbolType
  /** derivative contract type */
  contractType?: ContractType
  /** indicates if the instrument can currently be traded. */
  active: boolean
  /** date in ISO format */
  availableSince: string
  /** date in ISO format */
  availableTo?: string
  /** date in ISO format, when the instrument was first listed on the exchange */
  listing?: string
  /** in ISO format, for futures, options, expiring combos and prediction contracts, and perpetuals with a confirmed final settlement time */
  expiry?: string
  /** the underlying index for derivatives */
  underlyingIndex?: string
  /** underlying asset class */
  underlyingType?: UnderlyingType
  /** price tick size, price precision can be calculated from it */
  priceIncrement: number
  /** amount tick size, amount/size precision can be calculated from it */
  amountIncrement: number
  /** min order size */
  minTradeAmount: number
  /** minimum notional value */
  minNotional?: number
  /** consider it as illustrative only, as it depends in practice on account traded volume levels, different categories, VIP levels, owning exchange currency etc */
  makerFee: number
  /** consider it as illustrative only, as it depends in practice on account traded volume levels, different categories, VIP levels, owning exchange currency etc */
  takerFee: number
  /** only for derivatives */
  inverse?: boolean
  /** primarily for derivatives; also set on exchanges such as Bitnomial spot where spot orders trade in discrete contract lots */
  contractMultiplier?: number
  /** only for quanto instruments */
  quanto?: boolean
  /** currency in which margin and PnL of a derivative settle, or in which a prediction contract pays out, when provided */
  settlementCurrency?: string
  /** strike price, for options and strike-based futures such as MOVE contracts */
  strikePrice?: number
  /** option type, only for options */
  optionType?: 'call' | 'put'
  /** whether margin trading is supported (spot) */
  margin?: boolean
  /** if this instrument is an alias for another */
  aliasFor?: string
  /** historical changes to instrument parameters */
  changes?: {
    until: string
    priceIncrement?: number
    amountIncrement?: number
    contractMultiplier?: number
    minTradeAmount?: number
    minNotional?: number
    makerFee?: number
    takerFee?: number
    quanto?: boolean
    inverse?: boolean
    settlementCurrency?: string
    underlyingIndex?: string
    underlyingType?: UnderlyingType
    contractType?: ContractType
    expiry?: string
    quoteCurrency?: string
    type?: string
  }[]
}
