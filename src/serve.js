import { readFile, stat } from 'node:fs/promises'
import { extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

const contentTypes = {
  '.html': 'text/html',
  '.htm': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.swf': 'application/x-shockwave-flash',
  '.dcr': 'application/x-director',
  '.dir': 'application/x-director',
  '.dxr': 'application/x-director'
}

// Answer a request to an old site through Restage, which plays the movies of
// its pages: Restage's own modules under /restage/, nothing for the embeds the
// browser would fetch for plugins it doesn't have, the screen for pages opened
// directly, where their windows open as Netscape's did, and the pages with
// Restage added for the frames of that screen. `fetchSite` answers everything
// else as the site does. `hosts` names the servers that hosts the movies
// connect to are reached at:
export async function serveSite(request, fetchSite, { hosts = {} } = {}) {
  const { pathname } = new URL(request.url)
  const destination = request.headers.get('Sec-Fetch-Dest')
  const [, folder, path] = (
    pathname.match(/^\/restage\/(player|src)(\/.*)/) ?? []
  )
  if (folder) {
    // Restage changes as we work on it, so browsers check its modules on each
    // load instead of reusing old ones:
    const response = await serveFile(join(root, folder), path)
    response.headers.set('Cache-Control', 'no-cache')
    return response
  } else if (destination === 'embed' || destination === 'object') {
    return new Response(null, { status: 204 })
  } else {
    const response = await fetchSite(request)
    return response.headers.get('Content-Type')?.startsWith('text/html')
      ? destination === 'document'
        ? new Response(screen, {
            headers: { 'Content-Type': 'text/html; charset=windows-1252' }
          })
        : addPlayer(response, hosts)
      : response
  }
}

// Answer requests with the files of a folder, as a static site:
export function serveFolder(folder) {
  const path = folder instanceof URL ? fileURLToPath(folder) : folder
  return request => serveFile(path, new URL(request.url).pathname)
}

async function serveFile(folder, pathname) {
  const path = resolve(folder, `.${decodeURIComponent(pathname)}`)
  const file = (await stat(path).catch(() => null))?.isDirectory()
    ? join(path, 'index.html')
    : path
  // Paths that leave the folder find nothing:
  const isInside = !relative(folder, file).startsWith(`..${sep}`)
  const data = isInside ? await readFile(file).catch(() => null) : null
  return data
    ? new Response(data, {
        headers: {
          'Content-Type': (
            contentTypes[extname(file).toLowerCase()] ??
            'application/octet-stream'
          )
        }
      })
    : new Response(null, { status: 404 })
}

// Pages that don't say their encoding read as their screen's, which is
// Windows Latin-1, as browsers read such pages when these sites were made:
const screen = `<!DOCTYPE html>
<html>
<head>
<meta charset="windows-1252">
<script type="module" src="/restage/player/screen.js"></script>
</head>
<body></body>
</html>
`

// Add Restage's style and script to a page, before anything else it loads.
// Old pages are mostly ISO-8859-1, so their bytes stay as they are:
async function addPlayer(response, hosts) {
  const settings = new URLSearchParams(
    Object.entries(hosts).map(([host, server]) => ['host', `${host}=${server}`])
  )
  const query = settings.size ? `?${settings}` : ''
  const tags = (
    '<link rel="stylesheet" href="/restage/player/embed.css">' +
    `<script type="module" src="/restage/player/embed.js${query}"></script>`
  )
  const html = Buffer.from(await response.arrayBuffer()).toString('latin1')
  const index = html.search(/<head[\s>]/i)
  const end = index >= 0 ? html.indexOf('>', index) + 1 : 0
  const headers = new Headers(response.headers)
  headers.delete('Content-Length')
  return new Response(
    Buffer.from(html.slice(0, end) + tags + html.slice(end), 'latin1'),
    { status: response.status, headers }
  )
}
