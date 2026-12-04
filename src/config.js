// The movie configuration (DRCF, or VWCF in older movies), big-endian in
// both containers. Of its fields we only know the stage rect for sure.
export function parseConfig(payload) {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.length)
  const top = view.getInt16(4)
  const left = view.getInt16(6)
  const bottom = view.getInt16(8)
  const right = view.getInt16(10)
  return {
    stageRect: [left, top, right, bottom],
    stageWidth: right - left,
    stageHeight: bottom - top
  }
}
