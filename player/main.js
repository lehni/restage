import { playMovie } from './play.js'

// The page's settings, as `restage play` or the URL give them: the movie,
// its zoom, and the servers of the hosts it names:
const settings = new URLSearchParams(location.search)
const element = document.getElementById('stage')
await playMovie(element, settings.get('movie'), {
  zoom: Number(settings.get('zoom') ?? 1.5),
  hosts: Object.fromEntries(
    settings.getAll('host').map(host => host.split(/=(.*)/).slice(0, 2))
  )
})
// The page holds only the movie, which takes the keys from the start:
element.focus()
