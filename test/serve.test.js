import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { serveFolder, serveSite } from '../src/serve.js'

// A site with a page in ISO-8859-1, as old pages are, and a movie:
const page = Buffer.from(
  '<html><HEAD><title>Caf\xe9</title></HEAD><body></body></html>',
  'latin1'
)
const fetchSite = async request => {
  const { pathname } = new URL(request.url)
  return pathname === '/page.html'
    ? new Response(page, {
        headers: {
          'Content-Type': 'text/html; charset=iso-8859-1',
          'Content-Length': `${page.length}`
        }
      })
    : new Response('movie')
}

function request(path, destination, options) {
  return serveSite(
    new Request(`http://localhost:8080${path}`, {
      headers: destination ? { 'Sec-Fetch-Dest': destination } : {}
    }),
    fetchSite,
    options
  )
}

test('answers a page opened directly with the screen', async () => {
  const html = await (await request('/page.html', 'document')).text()
  assert.match(
    html,
    /<script type="module" src="\/restage\/player\/screen.js">/
  )
  assert.doesNotMatch(html, /embed\.js/)
  // The frames of pages that don't say their encoding take the screen's:
  assert.match(html, /<meta charset="windows-1252">/)
})

test('adds the player to pages in frames, keeping their bytes', async () => {
  const response = await request('/page.html', 'iframe', {
    hosts: { 'www.example.org': 'http://localhost:3000' }
  })
  const bytes = Buffer.from(await response.arrayBuffer())
  assert.equal(
    bytes.toString('latin1'),
    '<html><HEAD>' +
    '<link rel="stylesheet" href="/restage/player/embed.css">' +
    '<script type="module" src="/restage/player/embed.js' +
    '?host=www.example.org%3Dhttp%3A%2F%2Flocalhost%3A3000"></script>' +
    '<title>Caf\xe9</title></HEAD><body></body></html>'
  )
  assert.equal(response.headers.get('Content-Length'), null)
  assert.equal(
    response.headers.get('Content-Type'),
    'text/html; charset=iso-8859-1'
  )
})

test('gives the browser nothing for the embeds that Restage plays', async () => {
  assert.equal((await request('/movie.dcr', 'embed')).status, 204)
  assert.equal((await request('/movie.dcr', 'object')).status, 204)
  assert.equal(await (await request('/movie.dcr', 'empty')).text(), 'movie')
})

test(`serves Restage's own modules`, async () => {
  const response = await request('/restage/player/embed.js', 'script')
  assert.equal(
    await response.text(),
    readFileSync(new URL('../player/embed.js', import.meta.url), 'utf8')
  )
  assert.equal(response.headers.get('Content-Type'), 'text/javascript')
  // Only from its player and src folders, the rest is the site's:
  assert.equal(await (await request('/restage/bin/restage.js')).text(), 'movie')
  assert.equal((await request('/restage/src/..%2Fpackage.json')).status, 404)
})

test('serves a folder as a site', async () => {
  const fetchFolder = serveFolder(new URL('./movies/', import.meta.url))
  const response = await fetchFolder(
    new Request('http://localhost:8080/host.ls')
  )
  assert.equal(
    await response.text(),
    readFileSync(new URL('./movies/host.ls', import.meta.url), 'utf8')
  )
  const missing = await fetchFolder(
    new Request('http://localhost:8080/..%2F..%2Fpackage.json')
  )
  assert.equal(missing.status, 404)
})
