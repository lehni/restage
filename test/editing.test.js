import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  editText,
  getFieldSelection,
  getSelectionRects,
  getWordRange
} from '../src/editing.js'

// Two lines of 'hello world' wrapped after the space, 10 pixels a character:
const text = 'hello world'
const lines = [
  { start: 0, end: 6, positions: [0, 10, 20, 30, 40, 50, 60] },
  { start: 6, end: 11, positions: [0, 10, 20, 30, 40, 50] }
]

const edit = (selection, key, modifiers = {}) =>
  editText(text, selection, key, modifiers, lines)
const select = (selection, key, modifiers) =>
  edit(selection, key, modifiers).selection

test('types over the selection', () => {
  assert.deepEqual(edit([2, 2], 'X'), {
    text: 'heXllo world',
    selection: [3, 3]
  })
  assert.deepEqual(edit([6, 0], 'X'), { text: 'Xworld', selection: [1, 1] })
})

test('deletes the selection or the character at the caret', () => {
  assert.deepEqual(edit([2, 2], '\b'), {
    text: 'hllo world',
    selection: [1, 1]
  })
  assert.deepEqual(edit([2, 2], 'Delete'), {
    text: 'helo world',
    selection: [2, 2]
  })
  assert.deepEqual(edit([0, 6], '\b'), { text: 'world', selection: [0, 0] })
  assert.deepEqual(edit([0, 0], '\b'), { text, selection: [0, 0] })
})

test('moves the caret, and with Shift extends the selection', () => {
  const shiftDown = true
  assert.deepEqual(select([2, 2], 'ArrowLeft'), [1, 1])
  assert.deepEqual(select([2, 2], 'ArrowRight', { shiftDown }), [2, 3])
  // Without Shift, a selection collapses to its side:
  assert.deepEqual(select([2, 5], 'ArrowLeft'), [2, 2])
  assert.deepEqual(select([5, 2], 'ArrowRight'), [5, 5])
  assert.deepEqual(select([0, 0], 'ArrowLeft'), [0, 0])
})

test('moves by words with Option and to the ends with Command', () => {
  const [optionDown, commandDown, shiftDown] = [true, true, true]
  assert.deepEqual(select([2, 2], 'ArrowRight', { optionDown }), [5, 5])
  assert.deepEqual(select([8, 8], 'ArrowLeft', { optionDown }), [6, 6])
  const lineStart = select([8, 8], 'ArrowLeft', { commandDown, shiftDown })
  assert.deepEqual(lineStart, [8, 6])
  assert.deepEqual(select([2, 2], 'ArrowRight', { commandDown }), [6, 6])
  assert.deepEqual(select([8, 8], 'ArrowUp', { commandDown }), [0, 0])
  assert.deepEqual(select([2, 2], 'End'), [11, 11])
  assert.deepEqual(select([8, 8], 'Home'), [0, 0])
})

test('moves between lines at the same x', () => {
  assert.deepEqual(select([2, 2], 'ArrowDown'), [8, 8])
  assert.deepEqual(select([9, 9], 'ArrowUp'), [3, 3])
  // Beyond the first and the last line, to the ends of the text:
  assert.deepEqual(select([2, 2], 'ArrowUp'), [0, 0])
  assert.deepEqual(select([8, 8], 'ArrowDown', { shiftDown: true }), [8, 11])
})

test('selects all with Command-A', () => {
  assert.deepEqual(edit([3, 3], 'a', { commandDown: true }), {
    text,
    selection: [0, 11]
  })
})

test('finds the word at a position, or what lies between words', () => {
  assert.deepEqual(getWordRange(text, 2), [0, 5])
  assert.deepEqual(getWordRange(text, 5), [5, 6])
  assert.deepEqual(getWordRange(text, 11), [6, 11])
})

test('leaves other keys alone', () => {
  assert.deepEqual(edit([3, 3], 'Escape'), { text, selection: [3, 3] })
  assert.deepEqual(edit([3, 3], 'c', { commandDown: true }), {
    text,
    selection: [3, 3]
  })
})

test('selects to the edge of lines a selection continues past', () => {
  const box = [-2, 100]
  const placed = lines.map(line => ({ ...line, y: 10, ascent: 8, descent: 2 }))
  const rect = (x, width) => ({ x, y: 2, width, height: 10 })
  assert.deepEqual(getSelectionRects(placed, [2, 4], box), [rect(20, 20)])
  assert.deepEqual(getSelectionRects(placed, [2, 7], box), [
    rect(20, 80),
    rect(-2, 12)
  ])
  // Director fields fill to the edge where it reaches the end of the text:
  assert.deepEqual(getSelectionRects(placed, [8, 11], box), [rect(20, 30)])
  assert.deepEqual(getSelectionRects(placed, [8, 11], box, true), [
    rect(20, 80)
  ])
})

test('starts fields with the caret before their text, or all of it selected', () => {
  assert.deepEqual(getFieldSelection({ text, selection: null }), [0, 0])
  assert.deepEqual(
    getFieldSelection({ text, selection: null, autoTab: true }),
    [0, 11]
  )
  assert.deepEqual(getFieldSelection({ text, selection: [2, 4] }), [2, 4])
})
