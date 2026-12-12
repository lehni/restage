# Restage

Plays Macromedia Director and Flash movies again, inside the web pages that
embedded them.

Restage reads Director movies (`.dir`, `.dxr`, `.dcr`) and Flash movies
(`.swf`) as they are, turns their Lingo into JavaScript, and plays them in
the browser as Director 8.5 and the Shockwave plugin did, measured against
the real thing. Old pages keep their HTML: a script plays their movies in
place of the plugins, and their popup windows open as Netscape 4 drew them
on Mac OS 9.

Restage needs Node.js 26 or newer, and has no dependencies at runtime.

## Playing a movie

```sh
node bin/restage.js play movie.dir [-p 8080] [-z 1.5] [-n host=server]…
```

This serves the movie at `http://localhost:8080`, zoomed by `-z`, along with
the movies and files next to it, which it reaches by their names. Movies that
connect to servers, with `getNetText()` or the Multiuser Xtra, reach each host
given with `-n` at another server instead, e.g.
`-n www.example.org=http://localhost:3000`.

## Playing the movies of old pages

```sh
node bin/restage.js serve <folder|url> [-p 8080] [-n host=server]…
```

This serves an old site at `http://localhost:8080` with Restage playing the
movies of its pages, from a folder or from the server the site runs on. Each
page opens in a screen, where its popup windows open as Netscape 4 drew them on
Mac OS 9, and Restage plays the movies of its `<embed>` tags for Director and
Flash in place of the plugins, along with the `<object>` tags around them.
Their `sw1` to `sw9` attributes reach Lingo's `externalParamValue()`. Hosts
that the movies connect to can be pointed at other servers with `-n`, as with
`play`.

Servers of their own can do the same with Restage's `serveSite()`, which
answers a web `Request` with a `Response`, and asks the site for anything that
isn't Restage's own. In a Hono app:

```js
import { serveSite } from 'restage'

app.use('/*', async (c, next) => {
  const fetchSite = async () => (await next(), c.res)
  const hosts = { 'www.example.org': 'http://localhost:3000' }
  const response = await serveSite(c.req.raw, fetchSite, { hosts })
  // Once the site has answered, Hono only takes a new response by assignment,
  // and keeps the site's headers unless the old one is cleared first:
  c.res = undefined
  c.res = response
})
```

## Working with movie files

```sh
node bin/restage.js <command> …
```

- `export movie.dir [-o directory]` writes the members as files, in a
  folder per cast: scripts as Lingo and as JavaScript, bitmaps as PNG, Flash
  members as SWF, fonts as OpenType, sounds as WAV or MP3. `movie.json`,
  `cast.json` and `score.json` hold the rest.
- `coverage movie.dir…` tells how much of the Lingo the movies use Restage
  provides, and lists what it doesn't, most used first.
- `replace-members movie.dir out.dir name file…` writes a copy of the movie
  with members replaced: scripts from `.ls` files of Lingo, Flash members
  from `.swf` files.
- `add-members movie.dir out.dir name file.swf…` adds Flash members.
- `copy-members movie.dir from.dir out.dir name…` copies the named members of
  another movie into a copy of this one.
- `empty movie.dir out.dir` writes the movie without its members, score and
  file info, as a shell in its format to fill with other members.
- `publish movie.dir movie.dcr` writes the movie as Shockwave.

## Limits

Restage grew from a set of works made with Director 7 to MX 2004, and covers
what they use. Other movies may use Lingo or Xtras it doesn't provide yet:
`coverage` lists them. Text draws with the browser's fonts where movies
don't embed their own.

## Development

```sh
pnpm install
pnpm test
pnpm lint
```

[docs/architecture.md](docs/architecture.md) explains how the code fits
together, and how Restage measures what Director does.

The tests run on files made for them: movies that Director 8.5 made in
`test/movies`, and Flash movies that `test/helpers/swf.js` writes. Tests that
play the private works Restage grew from live in `test/works`, which git
ignores, and run only where those works are.

### Test movies

Each movie in `test/movies` comes from a Lingo generator of the same name:
`<name>.ls` has an `on generate` handler that creates the members and records
the score. To make `<name>.dir` again:

1. On the Windows machine, make a new folder, so the movie's file info holds no
   other path.
2. Copy the host into it, with `<name>.ls` renamed to `generate.ls`, and the
   files the generator imports.
3. Open the host in Director 8.5, or in the version the table names, and play
   it. It saves what the generator made as `movie.dir`, which goes back into
   `test/movies` as `<name>.dir`.

| Movie                                                    | Host                        | Needs                                    |
| -------------------------------------------------------- | --------------------------- | ---------------------------------------- |
| `basic`, `bitmaps`, `lenient`, `score`, `spans`, `texts` | `host.dir`                  |                                          |
| `sprites`                                                | `host.dir`                  | `rectangle.swf`                          |
| `player`                                                 | `host.dir`                  | `rectangle.swf`, `sound*.wav`, Open Sans |
| `casts`                                                  | `casts-host.dir`            |                                          |
| `settings`                                               | `settings-host.dir`         | `palette.bmp`                            |
| `scripts`                                                | `host.dir`                  |                                          |
| `scripts-mx`                                             | `host.dir`, in MX 2004      |                                          |
| `scripts-8`                                              | `host-8.dir`, in Director 8 |                                          |
| `scripts-7`                                              | `host-7.dir`, in Director 7 |                                          |

Open Sans has to be installed, as `player.ls` sets it as a font. Some hosts
were set up by hand. `casts-host.dir` is `host.dir` with a second internal cast
named `items`, added with File > New > Cast. `settings-host.dir`
is `host.dir` with a stage of 400 × 300 in #993300, System - Mac as its
palette, 200 score channels and a tempo of 12, and `palette.bmp` imported with
its palette. `host-7.dir` and `host-8.dir` are new movies with `host.ls` typed
in as their movie script.

`lines.dir` is drawn by hand, because lines that Lingo makes draw nothing in
Director 8.5. It is the empty movie of `lines.ls`, opened in Director 8.5, with
three lines drawn with the line tool and saved: of 2 pixels from (32, 27) to
(112, 67) and from (132, 67) to (212, 27), and of 1 pixel from (32, 107) to
(72, 127).

The `.dcr` files are what File > Publish made of `player.dir` in Director 8.5,
`scripts-8.dir` in Director 8 and `scripts-mx.dir` in MX 2004, with Publish
Settings set to Shockwave, which MX saves into the movie first.

## License

MIT, see [LICENSE](LICENSE).
