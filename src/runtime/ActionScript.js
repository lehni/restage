import { readString } from '../swf.js'

// Flash 4's actions, run on a clip: a stack machine over strings and numbers,
// where variables, frames and properties belong to the current target, which
// setTarget changes to another clip.

const propertyNames = [
  'x',
  'y',
  'scaleX',
  'scaleY',
  'currentFrame',
  'totalFrames',
  'alpha',
  'visible',
  'width',
  'height',
  'rotation',
  'target',
  'framesLoaded',
  'name',
  'dropTarget',
  'url',
  'highQuality',
  'focusRect',
  'soundBufferTime',
  'quality',
  'mouseX',
  'mouseY'
]

export function runActions(bytes, clip) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const stack = []
  const pop = () => stack.pop()
  const push = value => stack.push(value)
  // Pop b, then a, and push the result of a and b:
  const operate = fn => {
    const b = pop()
    const a = pop()
    push(fn(a, b))
  }
  let target = clip
  let offset = 0
  let steps = 0
  while (offset < bytes.length) {
    if (++steps > 100000) {
      throw new Error('Unable to run Flash actions: too many steps.')
    }
    const code = bytes[offset++]
    const length = code >= 0x80 ? view.getUint16(offset, true) : 0
    const data = code >= 0x80 ? offset + 2 : offset
    offset = data + length
    switch (code) {
      case 0x00:
        return
      case 0x04:
        target?.goToFrame(target.frame + 1)
        break
      case 0x05:
        target?.goToFrame(target.frame - 1)
        break
      case 0x06:
        if (target) {
          target.isPlaying = true
        }
        break
      case 0x07:
        if (target) {
          target.isPlaying = false
        }
        break
      case 0x0a:
        operate((a, b) => toNumber(a) + toNumber(b))
        break
      case 0x0b:
        operate((a, b) => toNumber(a) - toNumber(b))
        break
      case 0x0c:
        operate((a, b) => toNumber(a) * toNumber(b))
        break
      case 0x0d:
        operate((a, b) =>
          toNumber(b) === 0 ? '#ERROR#' : toNumber(a) / toNumber(b)
        )
        break
      case 0x0e:
        operate((a, b) => toFlag(toNumber(a) === toNumber(b)))
        break
      case 0x0f:
        operate((a, b) => toFlag(toNumber(a) < toNumber(b)))
        break
      case 0x10:
        operate((a, b) => toFlag(toNumber(a) && toNumber(b)))
        break
      case 0x11:
        operate((a, b) => toFlag(toNumber(a) || toNumber(b)))
        break
      case 0x12:
        push(toFlag(!toNumber(pop())))
        break
      case 0x13:
        operate((a, b) => toFlag(toString(a) === toString(b)))
        break
      case 0x14:
      case 0x31:
        push(toString(pop()).length)
        break
      case 0x15:
      case 0x35: {
        // Characters from a 1-based index:
        const count = toNumber(pop())
        const index = toNumber(pop())
        push(toString(pop()).substr(Math.max(index - 1, 0), count))
        break
      }
      case 0x17:
        pop()
        break
      case 0x18:
        push(Math.trunc(toNumber(pop())))
        break
      case 0x1c:
        push(target?.getVariable(toString(pop())) ?? '')
        break
      case 0x1d: {
        const value = pop()
        target?.setVariable(toString(pop()), value)
        break
      }
      // Flash skips what goes to a target it can't find, until the next one:
      case 0x20:
        target = clip.getClip(toString(pop()))
        break
      case 0x21:
        operate((a, b) => toString(a) + toString(b))
        break
      case 0x22: {
        const index = toNumber(pop())
        const path = toString(pop())
        push(target?.getClip(path)?.getProperty(propertyNames[index]) ?? '')
        break
      }
      case 0x23: {
        const value = pop()
        const index = toNumber(pop())
        const path = toString(pop())
        target?.getClip(path)?.setProperty(propertyNames[index], value)
        break
      }
      case 0x26:
        console.log(toString(pop()))
        break
      case 0x27: {
        const path = toString(pop())
        const isCentered = !!toNumber(pop())
        const bounds = toNumber(pop())
          ? [pop(), pop(), pop(), pop()].reverse().map(toNumber)
          : null
        const dragged = target?.getClip(path)
        if (dragged) {
          clip.flash.startDrag(dragged, isCentered, bounds)
        }
        break
      }
      case 0x28:
        clip.flash.stopDrag()
        break
      case 0x29:
        operate((a, b) => toFlag(toString(a) < toString(b)))
        break
      case 0x30:
        push(Math.floor(Math.random() * toNumber(pop())))
        break
      case 0x32:
      case 0x36:
        push(toString(pop()).charCodeAt(0) || 0)
        break
      case 0x33:
      case 0x37:
        push(String.fromCharCode(toNumber(pop())))
        break
      case 0x34:
        push(Date.now() - clip.flash.startTime)
        break
      // Going to a frame or label stops the clip. gotoAndPlay() plays after:
      case 0x81:
        if (target) {
          target.goToFrame(view.getUint16(data, true) + 1)
          target.isPlaying = false
        }
        break
      case 0x83: {
        const url = readString(bytes, data)
        clip.flash.getUrl(url, readString(bytes, data + url.length + 1))
        break
      }
      case 0x8b: {
        target = clip.getClip(readString(bytes, data))
        break
      }
      case 0x8c:
        if (target) {
          target.goToFrame(readString(bytes, data))
          target.isPlaying = false
        }
        break
      case 0x96:
        for (let i = data; i < offset;) {
          const type = bytes[i++]
          if (type === 0) {
            const string = readString(bytes, i)
            push(string)
            i += string.length + 1
          } else if (type === 1) {
            push(view.getFloat32(i, true))
            i += 4
          } else if (type === 2) {
            push(null)
          } else if (type === 3) {
            push(undefined)
          } else {
            throw new Error(`Unsupported Flash push type: '${type}'.`)
          }
        }
        break
      case 0x99:
        offset += view.getInt16(data, true)
        break
      case 0x9a: {
        const window = toString(pop())
        const url = toString(pop())
        // Flash 4's loadMovie() loads into the clip the window names:
        if (bytes[data] & 0x40) {
          const loaded = target?.getClip(window)
          if (loaded) {
            clip.flash.loadMovie(url, loaded)
          }
        } else {
          clip.flash.getUrl(url, window)
        }
        break
      }
      case 0x9d:
        if (toNumber(pop())) {
          offset += view.getInt16(data, true)
        }
        break
      case 0x9e: {
        const frame = pop()
        target?.callFrame(frame)
        break
      }
      case 0x9f: {
        const frame = pop()
        if (target) {
          target.goToFrame(
            typeof frame === 'number' || /^\d+$/.test(frame)
              ? toNumber(frame)
              : frame
          )
          target.isPlaying = !!(bytes[data] & 1)
        }
        break
      }
      default:
        throw new Error(`Unsupported Flash action: '0x${code.toString(16)}'.`)
    }
  }
}

// Flash 4 has no booleans and reads empty or non-numeric strings as 0:
function toNumber(value) {
  const number = typeof value === 'number' ? value : parseFloat(value)
  return Number.isNaN(number) ? 0 : number
}

function toFlag(value) {
  return value ? 1 : 0
}

// Numbers print with up to 15 significant digits, as Flash prints them:
function toString(value) {
  return typeof value === 'number'
    ? String(Number(value.toPrecision(15)))
    : value === undefined || value === null
      ? ''
      : String(value)
}
