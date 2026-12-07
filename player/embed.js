import { joinScreen } from './windows.js'

// Inside a screen, the page's windows open there:
joinScreen()

// Play the Shockwave and Flash movies a page embeds, in place of their plugins.
// Old pages wrap each <embed> in an <object> for Internet Explorer, which goes
// as well. This script's own URL names the servers of the hosts the movies
// connect to, as in `embed.js?host=www.example.org=http://localhost:8080`:
const settings = new URL(import.meta.url).searchParams
const hosts = Object.fromEntries(
  settings.getAll('host').map(host => host.split(/=(.*)/).slice(0, 2))
)

// Replace all embeds at once, so none shows the browser's missing plugin
// notice while the movies before it load:
const movies = [...document.querySelectorAll('embed[src]')].flatMap(embed => {
  const src = embed.getAttribute('src')
  // The plugins went by the embed's type, or else by the file's extension:
  const type = embed.getAttribute('type')
  const isMovie = (
    type === 'application/x-director' ||
    /\.(dcr|dir|dxr)(\?|$)/i.test(src)
  )
  const isFlash = (
    type === 'application/x-shockwave-flash' ||
    /\.swf(\?|$)/i.test(src)
  )
  if (isMovie || isFlash) {
    const element = document.createElement('div')
    const object = embed.closest('object') ?? embed
    object.replaceWith(element)
    return [{ embed, src, isMovie, element }]
  } else {
    return []
  }
})

// Load the player only now, as the browser shows its missing plugin notice in
// place of the embeds until they are replaced:
if (movies.length > 0) {
  const { playFlash, playMovie } = await import('./play.js')
  for (const { embed, src, isMovie, element } of movies) {
    if (isMovie) {
      // Shockwave passes the embed's sw1 to sw9 to externalParamValue():
      const externalParams = Object.fromEntries(
        [...embed.attributes]
          .filter(({ name }) => /^sw\d$/i.test(name))
          .map(({ name, value }) => [name.toLowerCase(), value])
      )
      await playMovie(element, src, { hosts, externalParams })
    } else {
      await playFlash(element, src)
    }
  }
}
