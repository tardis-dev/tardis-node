import { Transform } from 'stream'
import type { TransformCallback } from 'stream'

const NEW_LINE_BYTE = 10

// Inspired by https://github.com/maxogden/binary-split/blob/master/index.js.
// Batching lines lets replay cross the object-mode async iterator boundary once per decompressed chunk.
export class BinarySplitBatchStream extends Transform {
  private _bufferedChunks: Buffer[] = []
  private _bufferedLength = 0

  constructor() {
    super({
      readableObjectMode: true,
      // A batch can hold a full decompression chunk, so keep read-ahead deliberately small.
      readableHighWaterMark: 2
    })
  }

  _transform(chunk: Buffer, _: string, callback: TransformCallback) {
    if (chunk.length === 0) {
      callback()
      return
    }

    const lines: Buffer[] = []
    let lineStart = 0

    if (this._bufferedLength > 0) {
      const firstNewLineIndex = chunk.indexOf(NEW_LINE_BYTE)

      if (firstNewLineIndex === -1) {
        this._bufferedChunks.push(chunk)
        this._bufferedLength += chunk.length
        callback()
        return
      }

      if (firstNewLineIndex > 0) {
        this._bufferedChunks.push(chunk.subarray(0, firstNewLineIndex))
        this._bufferedLength += firstNewLineIndex
      }

      lines.push(this._bufferedChunks.length === 1 ? this._bufferedChunks[0] : Buffer.concat(this._bufferedChunks, this._bufferedLength))
      this._bufferedChunks = []
      this._bufferedLength = 0
      lineStart = firstNewLineIndex + 1
    }

    let newLineIndex = chunk.indexOf(NEW_LINE_BYTE, lineStart)
    while (newLineIndex !== -1) {
      lines.push(chunk.subarray(lineStart, newLineIndex))
      lineStart = newLineIndex + 1
      newLineIndex = chunk.indexOf(NEW_LINE_BYTE, lineStart)
    }

    if (lineStart < chunk.length) {
      const trailing = chunk.subarray(lineStart)
      this._bufferedChunks.push(trailing)
      this._bufferedLength = trailing.length
    }

    if (lines.length > 0) {
      this.push(lines)
    }
    callback()
  }

  _destroy(error: Error | null, callback: (error?: Error | null) => void) {
    this._bufferedChunks = []
    this._bufferedLength = 0
    callback(error)
  }
}
