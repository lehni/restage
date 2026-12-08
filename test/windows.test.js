import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { parseFeatures, placeWindow } from '../player/windows.js'

describe('parseFeatures()', () => {
  test('reads sizes, position and switches', () => {
    assert.deepEqual(
      parseFeatures(
        'width=760,height=420,left=480,top=300,resizable=0,scrollbars=0,status=0'
      ),
      {
        width: 760,
        height: 420,
        left: 480,
        top: 300,
        scrollbars: false,
        resizable: false
      }
    )
  })

  test('allows spaces and yes as a value', () => {
    assert.deepEqual(parseFeatures('width=520, height=360, scrollbars=yes'), {
      width: 520,
      height: 360,
      scrollbars: true,
      resizable: false
    })
  })

  test('opens a normal window without features', () => {
    for (const features of [undefined, '']) {
      assert.deepEqual(parseFeatures(features), {
        width: 640,
        height: 480,
        scrollbars: true,
        resizable: true
      })
    }
  })

  test('falls back to the default size', () => {
    assert.deepEqual(parseFeatures('scrollbars'), {
      width: 640,
      height: 480,
      scrollbars: true,
      resizable: false
    })
  })
})

describe('placeWindow()', () => {
  const screen = { width: 1000, height: 800 }

  test('keeps a window inside the screen', () => {
    assert.deepEqual(
      placeWindow({ left: 900, top: 50, width: 300, height: 200 }, screen),
      { left: 700, top: 50 }
    )
  })

  test('centres a window without a position', () => {
    assert.deepEqual(placeWindow({ width: 300, height: 200 }, screen), {
      left: 350,
      top: 300
    })
  })

  test('stacks a window without a position on the topmost one', () => {
    assert.deepEqual(
      placeWindow({ width: 300, height: 200 }, screen, { left: 100, top: 50 }),
      { left: 120, top: 70 }
    )
  })

  test('places a window larger than the screen at its corner', () => {
    assert.deepEqual(
      placeWindow({ left: 100, top: 100, width: 1200, height: 900 }, screen),
      { left: 0, top: 0 }
    )
  })
})
