import { Exchange, NormalizedData } from '../types.ts'
import { ascendexMappers } from './ascendex.ts'
import { asterMappers } from './aster.ts'
import { bingxMappers } from './bingx.ts'
import { backpackMappers } from './backpack.ts'
import { binanceMappers } from './binance.ts'
import { binanceDexMappers } from './binancedex.ts'
import { binanceEuropeanOptionsMappers } from './binanceeuropeanoptions.ts'
import { bitfinexMappers } from './bitfinex.ts'
import { bitflyerMappers } from './bitflyer.ts'
import { bitgetMappers } from './bitget.ts'
import { bithumbMappers } from './bithumb.ts'
import { bitmexMappers } from './bitmex.ts'
import { bitnomialMappers } from './bitnomial.ts'
import { bitstampMappers } from './bitstamp.ts'
import { bitvavoMappers } from './bitvavo.ts'
import { blockchainComMappers } from './blockchaincom.ts'
import { bullishMappers } from './bullish.ts'
import { bybitMappers } from './bybit.ts'
import { coinbaseMappers } from './coinbase.ts'
import { coinbaseDerivativesMappers } from './coinbasederivatives.ts'
import { coinbaseInternationalMappers } from './coinbaseinternational.ts'
import { coinflexMappers } from './coinflex.ts'
import { cryptoComMappers } from './cryptocom.ts'
import { cryptofacilitiesMappers } from './cryptofacilities.ts'
import { deltaMappers } from './delta.ts'
import { deltaIndiaMappers } from './delta_india.ts'
import { deribitMappers } from './deribit.ts'
import { dydxMappers } from './dydx.ts'
import { dydxV4Mappers } from './dydxv4.ts'
import { ftxMappers } from './ftx.ts'
import { gateIOMappers } from './gateio.ts'
import { gateIOFuturesMappers } from './gateiofutures.ts'
import { geminiMappers } from './gemini.ts'
import { hitBtcMappers } from './hitbtc.ts'
import { huobiMappers } from './huobi.ts'
import { hyperliquidMappers } from './hyperliquid.ts'
import { krakenMappers } from './kraken.ts'
import { kucoinMappers } from './kucoin.ts'
import { kucoinFuturesMappers } from './kucoinfutures.ts'
import { lighterMappers } from './lighter.ts'
import { Mapper } from './mapper.ts'
import { mexcFuturesMappers } from './mexcfutures.ts'
import { mexcMappers } from './mexc.ts'
import { okexMappers } from './okex.ts'
import { phemexMappers } from './phemex.ts'
import { poloniexMappers } from './poloniex.ts'
import { polymarketMappers } from './polymarket.ts'
import { serumMappers } from './serum.ts'
import { MapperCreator, mergeExchangeMappers } from './registry.ts'
import { upbitMappers } from './upbit.ts'
import { wooxMappers } from './woox.ts'
import { whitebitMappers } from './whitebit.ts'

export * from './mapper.ts'

type Normalizer<E extends Exchange, U extends NormalizedData> = (<T extends E>(exchange: T, localTimestamp: Date) => Mapper<T, U>) & {
  getLatest: <T extends E>(exchange: T) => Mapper<T, U>
  getSwitchDates: (exchange: E) => readonly Date[]
  dataType: U['type']
}

const registry = mergeExchangeMappers(
  ascendexMappers,
  asterMappers,
  bingxMappers,
  backpackMappers,
  binanceMappers,
  binanceDexMappers,
  binanceEuropeanOptionsMappers,
  bitfinexMappers,
  bitflyerMappers,
  bitgetMappers,
  bithumbMappers,
  bitmexMappers,
  bitnomialMappers,
  bitstampMappers,
  bitvavoMappers,
  blockchainComMappers,
  bullishMappers,
  bybitMappers,
  coinbaseMappers,
  coinbaseDerivativesMappers,
  coinbaseInternationalMappers,
  coinflexMappers,
  cryptoComMappers,
  cryptofacilitiesMappers,
  deltaMappers,
  deltaIndiaMappers,
  deribitMappers,
  dydxMappers,
  dydxV4Mappers,
  ftxMappers,
  gateIOMappers,
  gateIOFuturesMappers,
  geminiMappers,
  hitBtcMappers,
  huobiMappers,
  hyperliquidMappers,
  krakenMappers,
  kucoinMappers,
  kucoinFuturesMappers,
  lighterMappers,
  mexcFuturesMappers,
  mexcMappers,
  okexMappers,
  phemexMappers,
  poloniexMappers,
  polymarketMappers,
  serumMappers,
  upbitMappers,
  wooxMappers,
  whitebitMappers
)

export const normalizeTrades = createNormalizer('normalizeTrades', registry.trades, 'trade')
export const normalizeBookChanges = createNormalizer('normalizeBookChanges', registry.bookChanges, 'book_change')
export const normalizeDerivativeTickers = createNormalizer('normalizeDerivativeTickers', registry.derivativeTickers, 'derivative_ticker')
export const normalizeOptionsSummary = createNormalizer('normalizeOptionsSummary', registry.optionsSummary, 'option_summary')
export const normalizeLiquidations = createNormalizer('normalizeLiquidations', registry.liquidations, 'liquidation')
export const normalizeBookTickers = createNormalizer('normalizeBookTickers', registry.bookTickers, 'book_ticker')

function createNormalizer<E extends Exchange, U extends NormalizedData>(
  name: string,
  mappers: Partial<Record<E, MapperCreator<Exchange, U>>>,
  dataType: U['type']
): Normalizer<E, U> {
  function mapperFor<T extends E>(exchange: T) {
    const createMapper = mappers[exchange]
    if (createMapper === undefined) {
      throw new Error(`${name}: ${exchange} not supported`)
    }
    return createMapper as MapperCreator<T, U>
  }

  const normalize = <T extends E>(exchange: T, localTimestamp: Date) => mapperFor(exchange)(localTimestamp)
  normalize.getLatest = <T extends E>(exchange: T) => {
    const createMapper = mapperFor(exchange)
    return (createMapper.getLatest ?? createMapper)(new Date())
  }
  normalize.getSwitchDates = (exchange: E) => mappers[exchange]?.switchDates ?? []
  normalize.dataType = dataType
  return normalize
}
