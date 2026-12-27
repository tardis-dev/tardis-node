import { Transform } from 'stream'
import type { TransformCallback } from 'stream'

const NEW_LINE_BYTE = 10

// Inspired by https://github.com/maxogden/binary-split/blob/master/index.js.
// Batching lines lets replay cross the object-mode async iterator boundary once per decompressed chunk.
export class BinarySplitBatchStream extends Transform {
  private _partialLine: Buffer[] = []

  constructor() {
    super({
      readableObjectMode: true,
      // A batch can hold a full decompression chunk, so keep read-ahead deliberately small.
      readableHighWaterMark: 2
    })
  }

  _transform(chunk: Buffer, _: string, callback: TransformCallback) {
    const lines: Buffer[] = []
    let lineStart = 0
    let newLineIndex = chunk.indexOf(NEW_LINE_BYTE)

    while (newLineIndex !== -1) {
      let line = chunk.subarray(lineStart, newLineIndex)
      if (this._partialLine.length > 0) {
        line = Buffer.concat([...this._partialLine, line])
        this._partialLine = []
      }
      lines.push(line)
      lineStart = newLineIndex + 1
      newLineIndex = chunk.indexOf(NEW_LINE_BYTE, lineStart)
    }

    // A line can span many chunks, so join them once, when it ends.
    if (lineStart < chunk.length) {
      this._partialLine.push(chunk.subarray(lineStart))
    }
    if (lines.length > 0) {
      this.push(lines)
    }
    callback()
  }
}
