import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeWav } from '../src/wav.js'

test('writes sounds as 16-bit PCM WAV files', () => {
  // Two channels of three samples, interleaved after the 44-byte header:
  const bytes = encodeWav({
    sampleRate: 22050,
    samples: [
      Float32Array.of(0, 0.5, -1),
      Float32Array.of(-0.5, 32767 / 32768, 0)
    ]
  })
  const view = new DataView(bytes.buffer)
  const getTag = offset =>
    String.fromCharCode(...bytes.subarray(offset, offset + 4))
  assert.deepEqual(
    [0, 8, 12, 36].map(getTag),
    ['RIFF', 'WAVE', 'fmt ', 'data']
  )
  assert.equal(view.getUint32(4, true), bytes.length - 8)
  // PCM, channels, sample rate, bytes per second and frame, bits per sample:
  assert.deepEqual(
    [
      view.getUint16(20, true),
      view.getUint16(22, true),
      view.getUint32(24, true),
      view.getUint32(28, true),
      view.getUint16(32, true),
      view.getUint16(34, true)
    ],
    [1, 2, 22050, 88200, 4, 16]
  )
  assert.equal(view.getUint32(40, true), 12)
  assert.deepEqual(
    Array.from({ length: 6 }, (_, i) => view.getInt16(44 + i * 2, true)),
    [0, -16384, 16384, 32767, -32768, 0]
  )
})
