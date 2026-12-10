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

This serves the movie at `http://localhost:8080`, zoomed by `-z`. Movies that
connect to servers, with `getNetText()` or the Multiuser Xtra, reach each host
given with `-n` at another server instead, e.g.
`-n www.example.org=http://localhost:3000`.

## Playing the movies of old pages

Serve Restage's `player` and `src` folders with the pages, e.g. under
`/restage/`, and add this to the start of each page's `<head>`:

```html
<link rel="stylesheet" href="/restage/player/embed.css" />
<script type="module" src="/restage/player/embed.js"></script>
```

`embed.js` plays the movies of all `<embed>` tags for Director and Flash in
their place, along with the `<object>` tags around them. Their `sw1` to
`sw9` attributes reach Lingo's `externalParamValue()`. Hosts that movies
connect to can be pointed at other servers in the script's URL, as
`embed.js?host=www.example.org=http://localhost:3000`.

For the popup windows, answer a browser's request for a page with a screen
page instead, which shows the page in a frame and opens the windows above it:

```html
<script type="module" src="/restage/player/screen.js"></script>
```

The screen then loads the page itself, which the server can tell from its
`Sec-Fetch-Dest` header: `document` for the screen, `iframe` for the page.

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

Most tests play those works, which aren't part of this repository, and fail
without them.

`test/movies` holds movies Director 8.5 made for the tests, from Lingo: each
`<name>.ls` has an `on generate` handler that creates the members and records
the score. To make `<name>.dir` again, copy `host.dir` and `<name>.ls`, renamed
to `generate.ls`, into a folder on the Windows machine, so the movie's file info
holds no other path, along with the files the generator imports, as `player.ls`
imports `sound1.wav`, `sound2.wav` and `rectangle.swf`, and with the fonts it
records installed, as `player.ls` records Open Sans. Open `host.dir` in
Director 8.5 and play it: it saves the result as `movie.dir` in that folder, to
be copied back as `<name>.dir`. `casts.ls` runs in `casts-host.dir` instead:
`host.dir` with a second internal cast named `items`, added with File > New >
Cast. `settings.ls` runs in `settings-host.dir`: `host.dir` with a stage of
400 × 300 in #993300, System - Mac as its palette, 200 score channels and a
tempo of 12, set by hand, and `palette.bmp` imported with its palette.
`score.ls`, `sprites.ls`, `texts.ls` and `lenient.ls` run in `host.dir`
too, `sprites.ls` with `rectangle.swf`. `lines.dir` is the empty movie of
`lines.ls`, opened in Director 8.5 with lines drawn by hand with the line
tool, of 2 pixels from (32, 27) to (112, 67) and from (132, 67) to (212, 27),
and of 1 pixel from (32, 107) to (72, 127), and saved. `scripts.ls` runs in the hosts of every version, so each
compiles its scripts: `host-7.dir` in Director 7 makes `scripts-7.dir`, `host-8.dir` in
Director 8 `scripts-8.dir`, `host.dir` in 8.5 `scripts.dir` and in MX 2004
`scripts-mx.dir`. The hosts of 7 and 8 hold `host.ls` as their movie script,
typed into a new movie. The `.dcr` files are what File > Publish made of
`player.dir` in Director 8.5, `scripts-8.dir` in Director 8 and
`scripts-mx.dir` in MX 2004, whose Publish Settings were set to Shockwave,
which MX saves into the movie first.

## License

MIT, see [LICENSE](LICENSE).
