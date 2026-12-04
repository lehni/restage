// Use the web's own CompressionStream, so this runs in browsers and in Node:
export async function encodePng({ width, height, rgba }) {
  // Each row starts with its filter type, 0 for none:
  const raw = new Uint8Array((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw.set(
      rgba.subarray(y * width * 4, (y + 1) * width * 4),
      y * (width * 4 + 1) + 1
    )
  }
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header.set([8, 6, 0, 0, 0], 8) // 8-bit RGBA, no interlacing.
  const compressed = await compress(raw)
  return concat([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    createChunk('IHDR', header),
    createChunk('IDAT', compressed),
    createChunk('IEND', new Uint8Array(0))
  ])
}

async function compress(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(
    new CompressionStream('deflate')
  )
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

function createChunk(type, data) {
  const chunk = new Uint8Array(data.length + 12)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i)
  }
  chunk.set(data, 8)
  view.setUint32(data.length + 8, getCrc32(chunk.subarray(4, data.length + 8)))
  return chunk
}

function concat(arrays) {
  const result = new Uint8Array(
    arrays.reduce((length, array) => length + array.length, 0)
  )
  let offset = 0
  for (const array of arrays) {
    result.set(array, offset)
    offset += array.length
  }
  return result
}

let crcTable = null

function getCrc32(bytes) {
  crcTable ||= Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    return c >>> 0
  })
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}
