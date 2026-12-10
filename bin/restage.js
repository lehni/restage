#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { basename, dirname, extname, join, normalize } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { Movie } from '../src/Movie.js'
import {
  addMember,
  copyMembers,
  emptyMovie,
  publishMovie,
  replaceMember
} from '../src/editMovie.js'
import { exportMovie } from '../src/export.js'
import { getCoverage } from '../src/coverage.js'
import { Player } from '../src/runtime/Player.js'
import { serveFolder, serveSite } from '../src/serve.js'

const [command, file, ...options] = process.argv.slice(2)
const getOption = name => {
  const index = options.indexOf(name)
  return index >= 0 ? options[index + 1] : undefined
}

if (command === 'export' && file) {
  const directory = getOption('-o') ?? file.replace(/\.[^.]+$/, '') + '_export'
  const movie = new Movie(new Uint8Array(readFileSync(file)))
  await exportMovie(movie, directory, { file })
  console.log(`Exported ${movie.members.length} members to ${directory}`)
} else if (command === 'copy-members' && options.length >= 3) {
  // Write a copy of the movie with the named members of another one:
  const [from, out, ...names] = options
  const readMovie = path => new Movie(new Uint8Array(readFileSync(path)))
  writeFileSync(out, await copyMembers(readMovie(file), readMovie(from), names))
  console.log(`Copied ${names.length} members from ${from} into ${out}`)
} else if (command === 'empty' && options.length === 1) {
  // Write the movie without its members, score and file info, as a shell:
  const [out] = options
  const movie = new Movie(new Uint8Array(readFileSync(file)))
  writeFileSync(out, emptyMovie(movie))
  console.log(`Emptied ${file} into ${out}`)
} else if (command === 'publish' && options.length === 1) {
  // Write the movie as Shockwave:
  const [out] = options
  const movie = new Movie(new Uint8Array(readFileSync(file)))
  writeFileSync(out, await publishMovie(movie))
  console.log(`Published ${file} as ${out}`)
} else if (
  (command === 'replace-members' || command === 'add-members') &&
  options.length >= 3 &&
  options.length % 2 === 1
) {
  // Write a copy of the movie with members replaced or added: Lingo source
  // from .ls files, Flash movies from the others:
  const [out, ...pairs] = options
  const isAdding = command === 'add-members'
  const names = pairs.filter((_, i) => i % 2 === 0)
  let bytes = new Uint8Array(readFileSync(file))
  for (let i = 0; i < pairs.length; i += 2) {
    const path = pairs[i + 1]
    const content =
      extname(path) === '.ls'
        ? readFileSync(path, 'utf8')
        : new Uint8Array(readFileSync(path))
    bytes = await (isAdding ? addMember : replaceMember)(
      new Movie(bytes),
      pairs[i],
      content
    )
  }
  writeFileSync(out, bytes)
  console.log(
    `${isAdding ? 'Added' : 'Replaced'} ${names.join(', ')} in ${out}`
  )
} else if (command === 'coverage' && file) {
  // How much of the Lingo the movies use the runtime provides, by name and
  // by use, and what is missing, most used first:
  const files = [file, ...options]
  const kinds = {
    functions: 'Functions',
    properties: 'the',
    objects: 'Objects'
  }
  const totals = Object.fromEntries(
    Object.keys(kinds).map(kind => [kind, new Map()])
  )
  const failures = []
  for (const path of files) {
    try {
      const player = await Player.load(
        new Movie(new Uint8Array(readFileSync(path)))
      )
      for (const [kind, entries] of Object.entries(getCoverage(player))) {
        for (const [key, { name, count, isSupported }] of entries) {
          const total = (
            totals[kind].get(key) ?? { name, count: 0, movies: 0, isSupported }
          )
          total.count += count
          total.movies++
          totals[kind].set(key, total)
        }
      }
    } catch (error) {
      failures.push(`${path}: ${error.message}`)
    }
  }
  const percent = (part, whole) => `${(part / whole * 100).toFixed(1)}%`
  console.log(
    `${files.length - failures.length} of ${files.length} movies loaded`
  )
  for (const [kind, label] of Object.entries(kinds)) {
    const entries = [...totals[kind].values()]
    const supported = entries.filter(entry => entry.isSupported)
    const sum = list => list.reduce((sum, { count }) => sum + count, 0)
    console.log(
      `${label}: ${supported.length} of ${entries.length} names (${
        percent(supported.length, entries.length)
      }), ${percent(sum(supported), sum(entries))} of ${sum(entries)} uses`
    )
  }
  for (const [kind, label] of Object.entries(kinds)) {
    const missing = [...totals[kind].values()]
      .filter(entry => !entry.isSupported)
      .sort((a, b) => b.count - a.count)
    if (missing.length) {
      console.log(`\nMissing ${label}:`)
      for (const { name, count, movies } of missing) {
        console.log(`  ${name}: ${count} uses in ${movies} movies`)
      }
    }
  }
  if (failures.length) {
    console.log(`\nNot loaded:\n  ${failures.join('\n  ')}`)
  }
} else if (command === 'play' && existsSync(file ?? '')) {
  // Serve the player and the modules it imports from this repository, and the
  // movie under its own name, which Lingo reads as `the movieName`:
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const contentTypes = { '.html': 'text/html', '.js': 'text/javascript' }
  const port = +(getOption('-p') ?? 8080)
  // The page's settings, which go into its URL: the movie, the zoom, and the
  // servers of hosts the movie names, as -n <host>=<server>:
  const movieName = basename(file)
  const settings = new URLSearchParams([
    ['movie', movieName],
    ...(getOption('-z') ? [['zoom', getOption('-z')]] : []),
    ...options
      .filter((option, index) => options[index - 1] === '-n')
      .map(host => ['host', host])
  ])
  const server = createServer((request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost')
      const path = normalize(decodeURIComponent(url.pathname))
      if (path === '/' && !url.search) {
        response.writeHead(302, { Location: `/?${settings}` })
        response.end()
      } else {
        const target =
          path === '/'
            ? join(root, 'player/index.html')
            : path === `/${movieName}`
              ? file
              : /^\/(src|player)\//.test(path)
                ? join(root, path)
                : null
        const data = readFileSync(target)
        const type = contentTypes[extname(target)] ?? 'application/octet-stream'
        response.writeHead(200, { 'Content-Type': type })
        response.end(data)
      }
    } catch {
      response.writeHead(404)
      response.end()
    }
  })
  server.listen(port, 'localhost', () => {
    console.log(`Playing ${file} at http://localhost:${port}`)
  })
} else if (command === 'serve' && file) {
  // Serve an old site with Restage playing its movies, from a folder or from
  // the server it runs on, which gets the requests without their compression,
  // as fetch() would undo it but keep its header:
  const port = +(getOption('-p') ?? 8080)
  const hosts = Object.fromEntries(
    options
      .filter((option, index) => options[index - 1] === '-n')
      .map(host => host.split(/=(.*)/).slice(0, 2))
  )
  const fetchSite = /^https?:\/\//.test(file)
    ? request => {
        const { pathname, search } = new URL(request.url)
        const headers = new Headers(request.headers)
        headers.delete('Host')
        headers.delete('Accept-Encoding')
        return fetch(
          new Request(new URL(pathname + search, file), {
            method: request.method,
            headers,
            body: request.body,
            duplex: 'half',
            redirect: 'manual'
          })
        )
      }
    : serveFolder(file)
  const server = createServer(async (incoming, outgoing) => {
    const { method, url, headers } = incoming
    const request = new Request(new URL(url, `http://${headers.host}`), {
      method,
      headers: Object.entries(headers).filter(([, value]) => value != null),
      body: ['GET', 'HEAD'].includes(method) ? null : Readable.toWeb(incoming),
      duplex: 'half'
    })
    const response = await serveSite(request, fetchSite, { hosts }).catch(
      error => {
        console.error(error)
        return new Response(null, { status: 502 })
      }
    )
    const cookies = response.headers.getSetCookie()
    outgoing.writeHead(response.status, {
      ...Object.fromEntries(response.headers),
      ...(cookies.length ? { 'Set-Cookie': cookies } : {})
    })
    outgoing.end(Buffer.from(await response.arrayBuffer()))
  })
  server.listen(port, 'localhost', () => {
    console.log(`Serving ${file} with Restage at http://localhost:${port}`)
  })
} else {
  console.error(
    'Usage: restage export <movie.dir> [-o <directory>]\n' +
    '       restage play <movie.dir> [-p <port>] [-z <zoom>] [-n <host>=<server>]…\n' +
    '       restage serve <folder|url> [-p <port>] [-n <host>=<server>]…\n' +
    '       restage copy-members <movie.dir> <from.dir> <out.dir> <name>…\n' +
    '       restage replace-members <movie.dir> <out.dir> <member> <file.swf|.ls>…\n' +
    '       restage add-members <movie.dir> <out.dir> <member> <file.swf>…\n' +
    '       restage empty <movie.dir> <out.dir>\n' +
    '       restage publish <movie.dir> <movie.dcr>\n' +
    '       restage coverage <movie.dir>…'
  )
  process.exit(1)
}
