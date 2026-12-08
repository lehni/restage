import {
  date,
  image,
  list,
  point,
  propList,
  rect,
  rgb,
  symbol,
  ScriptObject
} from './lingo/values.js'
import { chunkKinds } from './lingo/decompile.js'
import { CastLib } from './runtime/CastLib.js'
import { FileIO } from './runtime/FileIO.js'
import { Member } from './runtime/Member.js'
import { Multiuser, createMessage } from './runtime/Multiuser.js'

// The Director names a loaded movie's scripts use, by kind, each with how
// often they use it and whether the runtime provides it: the functions and
// commands they call, the `the` properties, and the properties and methods
// of objects. The movie's own handlers, properties and globals aren't
// Director's and stay out. Lingo ignores case, so the maps go by lower case.
export function getCoverage(player) {
  const { compiler, lingo } = player
  const ownNames = new Set(
    compiler.scripts
      .flatMap(({ ast }) => [
        ...ast.handlers.map(handler => handler.name),
        ...ast.properties,
        ...ast.globals
      ])
      .map(name => name.toLowerCase())
  )
  const coverage = {
    functions: new Map(),
    properties: new Map(),
    objects: new Map()
  }
  const symbols = []
  const count = (kind, name) => {
    const key = name.toLowerCase()
    if (!ownNames.has(key)) {
      const entry = coverage[kind].get(key) ?? { name, count: 0 }
      entry.count++
      coverage[kind].set(key, entry)
    }
  }
  const visit = node => {
    if (Array.isArray(node)) {
      node.forEach(visit)
    } else if (node && typeof node === 'object') {
      const { type } = node
      if (type === 'CallExpression') {
        count('functions', node.callee)
      } else if (type === 'Command') {
        count('functions', node.name)
      } else if (type === 'The') {
        count('properties', node.name)
      } else if (type === 'Property' || type === 'MethodCall') {
        count('objects', node.name)
      } else if (type === 'Symbol') {
        symbols.push(node.name)
      }
      Object.values(node).forEach(visit)
    }
  }
  for (const { ast } of compiler.scripts) {
    visit(ast.handlers)
  }
  // What the runtime provides, by kind:
  const supportedNames = {
    // `new`, `do` and `field` compile to functions of other names:
    functions: getNames([lingo, { new: 0, do: 0, field: 0 }]),
    properties: getNames([lingo.the]),
    // Objects' properties and methods are what the runtime's objects have,
    // chunks, which the compiler reads in their singular and plural names,
    // `ilk`, which it reads as `ilk()`, and the properties of property lists,
    // which the movie names as symbols or Multiuser messages have:
    objects: getNames([
      player.getSprite(1),
      lingo.the.stage,
      ScriptObject.prototype,
      Member.prototype,
      CastLib.prototype,
      FileIO.prototype,
      Multiuser.prototype,
      list(),
      propList(),
      point(0, 0),
      rect(0, 0, 0, 0),
      rgb(0, 0, 0),
      date(2000, 1, 1),
      image(1, 1),
      symbol('symbol'),
      Object.fromEntries(
        [...chunkKinds.flatMap(kind => [kind, `${kind}s`]), 'ilk'].map(
          kind => [kind, 0]
        )
      ),
      Object.fromEntries(
        [
          ...symbols,
          ...createMessage().entries.map(([key]) => key.name)
        ].map(name => [name, 0])
      )
    ])
  }
  for (const [kind, entries] of Object.entries(coverage)) {
    for (const [key, entry] of entries) {
      entry.isSupported = supportedNames[kind].has(key)
    }
  }
  return coverage
}

// The lower-case names of objects and of what they inherit:
function getNames(objects) {
  const names = new Set()
  for (let object of objects) {
    while (object && object !== Object.prototype) {
      for (const name of Object.getOwnPropertyNames(object)) {
        names.add(name.toLowerCase())
      }
      object = Object.getPrototypeOf(object)
    }
  }
  return names
}
