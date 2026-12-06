import { getView, readRect } from './bytes.js'
import { getPaletteId } from './palettes.js'

// The movie configuration (DRCF, or VWCF in older movies), big-endian in
// both containers.
export function readConfig(payload) {
  const view = getView(payload)
  const stageRect = readRect(view, 4)
  const [left, top, right, bottom] = stageRect
  return {
    stageRect,
    stageWidth: right - left,
    stageHeight: bottom - top,
    frameRate: view.getInt16(54),
    // The version of Director that saved the movie, as `the fileVersion`
    // counts them: 1224 and up for Director 7, 1700 and up for 8.5:
    directorVersion: view.getInt16(36),
    // An RGB colour with its red at 27 and green and blue at 18 and 19, or a
    // palette index:
    stageColor:
      payload[26] === 1
        ? [payload[27], payload[18], payload[19]]
        : view.getUint16(26),
    defaultPalette: {
      castLib: view.getInt16(76),
      id: getPaletteId(view.getInt16(78))
    }
  }
}
