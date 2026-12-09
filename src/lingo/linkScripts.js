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
    runHandler,
    ...environment,
    globals: {},
    movie: {}
  }
  const missing = {}
  for (const { name, scriptType, code, map, uses } of compiled) {
    const script = await linkScript({ code, map }, lingo)
    if (scriptType === 'movie') {
      // The first movie handler of a name wins, as Director finds it first:
      for (const [key, handler] of Object.entries(script)) {
        lingo.movie[key] ??= handler
      }
    } else {
      // Script objects print as offspring of their script:
      script.scriptName = name
      scripts[name.toLowerCase()] = script
    }
    const names = uses.filter(name => !(name in lingo))
    if (names.length) {
      missing[name] = names
    }
  }
  return { lingo, scripts, missing }
}

// Import one compiled script into a movie's Lingo environment:
export async function linkScript({ code, map }, lingo) {
  const define = await importModule(code, map)
  return define(lingo)
}

// Pausing handlers return generators, others their result:
export function* runHandler(result) {
  return typeof result?.next === 'function' ? yield* result : result
}

// `new(script "x", …)` makes an instance and calls its `new` handler:
export function newObject(Script, ...args) {
  return initObject(createInstance(Script), args)
}

// The `new` handler returns the instance or something else:
export function initObject(instance, args) {
  return instance.new ? instance.new(...args) ?? instance : instance
}

// Objects give their own handlers through this key, while Lingo's calls to
// them may go elsewhere, as the player routes them:
export const ownHandlers = Symbol('ownHandlers')

// An instance of a script, whose handlers Lingo calls through `route()`
// where it gives a function. One that declares `ancestor` hands what it
// doesn't have to its ancestor, as Lingo does: inherited handlers run with
// the child as `me`, and properties the script doesn't declare are the
// ancestor's:
export function createInstance(Script, route = () => null) {
  const instance = new Script()
  return new Proxy(inheritAncestor(instance), {
    get(target, key, receiver) {
      return key === ownHandlers
        ? target
        : typeof key === 'string' && route(receiver, key) ||
          Reflect.get(target, key, receiver)
    }
  })
}

function inheritAncestor(instance) {
  return 'ancestor' in instance
    ? new Proxy(instance, {
        get(target, key, receiver) {
          const { ancestor } = target
          if (typeof key === 'symbol' || key in target || !ancestor) {
            return Reflect.get(target, key, receiver)
          } else {
            const value = Reflect.get(ancestor, key, receiver)
            return typeof value === 'function' ? value.bind(receiver) : value
          }
        },

        set(target, key, value, receiver) {
          const { ancestor } = target
          if (typeof key === 'symbol' || key in target || !ancestor) {
            return Reflect.set(target, key, value, receiver)
          } else {
            ancestor[key] = value
            return true
          }
        },

        has(target, key) {
          return key in target || !!target.ancestor && key in target.ancestor
        }
      })
    : instance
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
