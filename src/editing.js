// Edit text as fields did on the Mac: keys move the caret, with Shift they
// extend the selection from its anchor, and typing replaces the selection.
// Selections are [anchor, caret], lines have their start, end and the x of
// each position from start to end:
export function editText(text, selection, key, modifiers, lines) {
  const { shiftDown, commandDown, optionDown } = modifiers
  const [anchor, caret] = selection
  const [start, end] = getRange(selection)
  const select = position => ({
    text,
    selection: [shiftDown ? anchor : position, position]
  })
  const replace = (from, to, string) => ({
    text: text.slice(0, from) + string + text.slice(to),
    selection: [from + string.length, from + string.length]
  })
  const line = getLine(lines, caret)
  const getPositionOnLine = offset => {
    const other = lines[lines.indexOf(line) + offset]
    return other
      ? getLinePosition(other, line.positions[caret - line.start])
      : offset < 0
        ? 0
        : text.length
  }
  if (commandDown && key === 'a') {
    return { text, selection: [0, text.length] }
  } else if (commandDown && key.length === 1) {
    return { text, selection }
  } else if (key === '\b' || key === 'Delete') {
    return start < end
      ? replace(start, end, '')
      : key === '\b'
        ? replace(Math.max(caret - 1, 0), caret, '')
        : replace(caret, caret + 1, '')
  } else if (key === 'ArrowLeft') {
    return select(
      commandDown
        ? line.start
        : optionDown
          ? getWordStart(text, caret)
          : start < end && !shiftDown
            ? start
            : Math.max(caret - 1, 0)
    )
  } else if (key === 'ArrowRight') {
    return select(
      commandDown
        ? line.end
        : optionDown
          ? getWordEnd(text, caret)
          : start < end && !shiftDown
            ? end
            : Math.min(caret + 1, text.length)
    )
  } else if (key === 'ArrowUp' || key === 'Home') {
    return select(
      commandDown || key === 'Home' ? 0 : getPositionOnLine(-1)
    )
  } else if (key === 'ArrowDown' || key === 'End') {
    return select(
      commandDown || key === 'End' ? text.length : getPositionOnLine(1)
    )
  } else if (key.length === 1 && (key >= ' ' || key === '\r')) {
    return replace(start, end, key)
  } else {
    return { text, selection }
  }
}

// Fields start with the caret before their text, or with all of it selected
// when they auto tab, until a click or a key sets their selection:
export function getFieldSelection({ text, selection, autoTab }) {
  return selection ?? (autoTab ? [0, text.length] : [0, 0])
}

// The start and end of a selection, whichever way it was made:
export function getRange([anchor, caret]) {
  return [Math.min(anchor, caret), Math.max(anchor, caret)]
}

// The line a position is on, the later one where a wrapped line ends:
export function getLine(lines, position) {
  return lines.findLast(line => line.start <= position) ?? lines[0]
}

// The rectangles a selection covers on its lines, to the box's edges on lines
// it continues past, and on the last one where Director fields fill it up:
export function getSelectionRects(
  lines,
  [start, end],
  [left, right],
  isFilledToEnd = false
) {
  const getX = (line, position) => line.positions[position - line.start]
  const last = lines.at(-1)
  return lines
    .filter(line => start < line.end && end > line.start)
    .map(line => {
      const x = start <= line.start ? left : getX(line, start)
      const isContinued = (
        end > line.end ||
        isFilledToEnd && line === last && end === line.end
      )
      return {
        x,
        y: line.y - line.ascent,
        width: (isContinued ? right : getX(line, end)) - x,
        height: line.ascent + line.descent
      }
    })
}

// The position nearest to a point, on the line it's at or the first:
export function getPositionAt(lines, x, y) {
  const line = lines.findLast(line => line.y - line.ascent <= y) ?? lines[0]
  return getLinePosition(line, x)
}

// The position on a line nearest to an x:
function getLinePosition(line, x) {
  const { start, positions } = line
  let index = 0
  for (let i = 1; i < positions.length; i++) {
    if (Math.abs(positions[i] - x) < Math.abs(positions[index] - x)) {
      index = i
    }
  }
  return start + index
}

// Double clicks select the word at a position, or the run of what isn't one
// there, by the character after it or before it at the end:
export function getWordRange(text, position) {
  const isWord = isWordChar(text[position] ?? text[position - 1] ?? '')
  let start = position
  let end = position
  while (start > 0 && isWordChar(text[start - 1]) === isWord) {
    start--
  }
  while (end < text.length && isWordChar(text[end]) === isWord) {
    end++
  }
  return [start, end]
}

// Words start after what isn't one, skipping that first:
function getWordStart(text, position) {
  while (position > 0 && !isWordChar(text[position - 1])) {
    position--
  }
  while (position > 0 && isWordChar(text[position - 1])) {
    position--
  }
  return position
}

function getWordEnd(text, position) {
  while (position < text.length && !isWordChar(text[position])) {
    position++
  }
  while (position < text.length && isWordChar(text[position])) {
    position++
  }
  return position
}

function isWordChar(char) {
  return /[\p{L}\p{N}]/u.test(char)
}
