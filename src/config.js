import { getPaletteId } from './palettes.js'

// The movie configuration (DRCF, or VWCF in older movies), big-endian in
// both containers.
export function parseConfig(payload) {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.length)
  const top = view.getInt16(4)
  const left = view.getInt16(6)
  const bottom = view.getInt16(8)
  const right = view.getInt16(10)
  return {
    stageRect: [left, top, right, bottom],
    stageWidth: right - left,
    frameRate: view.getInt16(54),
    stageHeight: bottom - top,
    // An RGB colour with its red at 27 and green and blue at 18 and 19, or a
    // palette index:
    stageColor: payload[26] === 1
      ? [payload[27], payload[18], payload[19]]
      : view.getUint16(26),
    defaultPalette: {
      castLib: view.getInt16(76),
      id: getPaletteId(view.getInt16(78))
    }
  }
}
