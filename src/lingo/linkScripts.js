import * as values from './values.js'

// Import a movie's compiled scripts and hand each its Lingo environment: the
// value library, the given environment (the runtime's `the`, `sprite()`, …),
// the movie's globals and its movie handlers. `missing` lists the names
// scripts use that the environment doesn't provide yet.
export async function linkScripts(compiled, environment = {}) {
  const scripts = {}
  const lingo = {
    ...values,
    script: name => scripts[String(name).toLowerCase()],
    newObject,
    ...environment,
    globals: {},
    movie: {}
  }
  const missing = {}
  for (const { name, scriptType, code, map, uses } of compiled) {
    const define = await importModule(code, map)
    const script = define(lingo)
    if (scriptType === 'movie') {
      // The first movie handler of a name wins, as Director finds it first:
      for (const [key, handler] of Object.entries(script)) {
        lingo.movie[key] ??= handler
      }
    } else {
      scripts[name.toLowerCase()] = script
    }
    const names = uses.filter(name => !(name in lingo))
    if (names.length) {
      missing[name] = names
    }
  }
  return { lingo, scripts, missing }
}

// `new(script "x", …)` makes an instance and calls its `new` handler, which
// returns the instance or something else:
function newObject(Script, ...args) {
  const instance = new Script()
  return instance.new ? instance.new(...args) ?? instance : instance
}

// With the source map inline, devtools show the Lingo:
function importModule(code, map) {
  const source = `${code}//# sourceMappingURL=data:application/json;base64,${
    encodeBase64(JSON.stringify(map))
  }\n`
  return import(`data:text/javascript,${encodeURIComponent(source)}`)
    .then(module => module.default)
}

function encodeBase64(text) {
  let binary = ''
  for (const byte of new TextEncoder().encode(text)) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}
