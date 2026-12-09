// Write sounds as 16-bit PCM WAV files, from their samples per channel, as
// the sound members' decoder reads them:
export function encodeWav({ sampleRate, samples }) {
  const channelCount = samples.length
  const sampleCount = samples[0]?.length ?? 0
  const frameSize = channelCount * 2
  const dataSize = sampleCount * frameSize
  const bytes = new Uint8Array(44 + dataSize)
  const view = new DataView(bytes.buffer)
  const writeTag = (offset, tag) =>
    bytes.set(
      [...tag].map(char => char.charCodeAt(0)),
      offset
    )
  writeTag(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeTag(8, 'WAVE')
  writeTag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, channelCount, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * frameSize, true)
  view.setUint16(32, frameSize, true)
  view.setUint16(34, 16, true)
  writeTag(36, 'data')
  view.setUint32(40, dataSize, true)
  for (let i = 0; i < sampleCount; i++) {
    for (let channel = 0; channel < channelCount; channel++) {
      const value = Math.round(samples[channel][i] * 32768)
      view.setInt16(
        44 + i * frameSize + channel * 2,
        Math.max(-32768, Math.min(32767, value)),
        true
      )
    }
  }
  return bytes
}
