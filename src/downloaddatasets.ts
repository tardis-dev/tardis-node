import { existsSync } from 'node:fs'
import { debug } from './debug.ts'
import { DatasetType } from './exchangedetails.ts'
import { forEachConcurrent } from './foreachconcurrent.ts'
import { addDays, downloadDatasetFile, parseAsUTCDate, RequestSlots, sequence } from './handy.ts'
import { getOptions } from './options.ts'
import { Exchange } from './types.ts'

const DEFAULT_CONCURRENCY = 20
const MILLISECONDS_IN_SINGLE_DAY = 24 * 60 * 60 * 1000
const DEFAULT_DOWNLOAD_DIR = './datasets'
const DATASET_DOWNLOAD_ATTEMPT_TIMEOUT_MS = 120_000

export async function downloadDatasets(downloadDatasetsOptions: DownloadDatasetsOptions) {
  const options = getOptions()
  const { exchange, dataTypes, symbols } = downloadDatasetsOptions
  const apiKey = downloadDatasetsOptions.apiKey !== undefined ? downloadDatasetsOptions.apiKey : options.apiKey
  const downloadDir = downloadDatasetsOptions.downloadDir !== undefined ? downloadDatasetsOptions.downloadDir : DEFAULT_DOWNLOAD_DIR
  const format = downloadDatasetsOptions.format !== undefined ? downloadDatasetsOptions.format : 'csv'
  const getFilename = downloadDatasetsOptions.getFilename !== undefined ? downloadDatasetsOptions.getFilename : getFilenameDefault
  const skipIfExists = downloadDatasetsOptions.skipIfExists === undefined ? true : downloadDatasetsOptions.skipIfExists
  const verifyMd5 = downloadDatasetsOptions.verifyMd5 === true
  const concurrency = downloadDatasetsOptions.concurrency !== undefined ? downloadDatasetsOptions.concurrency : DEFAULT_CONCURRENCY

  if (concurrency < 1) {
    throw new Error('Invalid "concurrency" argument. Please provide value greater than 0.')
  }

  // in case someone provided 'api/exchange' symbol, transform it to symbol that is accepted by datasets API
  const datasetsSymbols = new Set(symbols.map((s) => s.replace(/\/|:/g, '-').toUpperCase()))
  const { daysCountToFetch, startDate } = getDownloadDateRange(downloadDatasetsOptions)
  const dayOffsets = [daysCountToFetch - 1, ...sequence(daysCountToFetch - 1)]

  // Lists every file once, with the last and the first day of each symbol and data type at the front.
  function* listFiles() {
    for (const symbol of datasetsSymbols) {
      for (const dataType of new Set(dataTypes)) {
        for (const offset of dayOffsets) {
          yield { symbol, dataType, date: addDays(startDate, offset) }
        }
      }
    }
  }

  const requestSlots = new RequestSlots(concurrency)

  async function downloadFile({ symbol, dataType, date }: { symbol: string; dataType: DatasetType; date: Date }) {
    const day = date.toISOString().slice(0, 10).replaceAll('-', '/')
    const url = `${options.datasetsEndpoint}/${exchange}/${dataType}/${day}/${encodeURIComponent(symbol)}.${format}.gz`
    const downloadPath = `${downloadDir}/${getFilename({ dataType, date, exchange, format, symbol })}`
    if (skipIfExists && existsSync(downloadPath)) {
      debug('dataset %s already exists, skipping download', downloadPath)
      return
    }

    await downloadDatasetFile({
      url,
      downloadPath,
      userAgent: options._userAgent,
      apiKey,
      attemptTimeoutMS: DATASET_DOWNLOAD_ATTEMPT_TIMEOUT_MS,
      verifyMd5,
      requestSlots
    })
  }

  // Check access to both ends of the range before starting the rest.
  const files = listFiles()
  for (let i = 0; i < 2; i++) {
    const { value: file } = files.next()
    if (file !== undefined) await downloadFile(file)
  }
  await forEachConcurrent(files, concurrency, downloadFile)
}

export function sanitizeForFilename(s: string) {
  return s.replace(/[:\\/?*<>|"]/g, '-')
}

function getFilenameDefault({ exchange, dataType, format, date, symbol }: GetFilenameOptions) {
  return `${exchange}_${dataType}_${date.toISOString().split('T')[0]}_${sanitizeForFilename(symbol)}.${format}.gz`
}

function getDownloadDateRange({ from, to }: DownloadDatasetsOptions) {
  if (!from || isNaN(Date.parse(from))) {
    throw new Error(`Invalid "from" argument: ${from}. Please provide valid date string.`)
  }

  if (!to || isNaN(Date.parse(to))) {
    throw new Error(`Invalid "to" argument: ${to}. Please provide valid date string.`)
  }

  const toDate = parseAsUTCDate(to)
  const fromDate = parseAsUTCDate(from)
  const daysCountToFetch = Math.floor((toDate.getTime() - fromDate.getTime()) / MILLISECONDS_IN_SINGLE_DAY)

  if (daysCountToFetch < 1) {
    throw new Error(`Invalid "to" and "from" arguments combination. Please provide "to" day that is later than "from" day.`)
  }

  return {
    startDate: fromDate,
    daysCountToFetch
  }
}

type GetFilenameOptions = {
  exchange: Exchange
  dataType: DatasetType
  symbol: string
  date: Date
  format: string
}

type DownloadDatasetsOptions = {
  exchange: Exchange
  dataTypes: DatasetType[]
  symbols: string[]
  from: string
  to: string
  format?: 'csv'
  apiKey?: string
  downloadDir?: string
  getFilename?: (options: GetFilenameOptions) => string
  skipIfExists?: boolean
  verifyMd5?: boolean
  concurrency?: number
}
