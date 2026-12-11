# How Restage works

Restage plays a Director movie in four steps. It reads the file into chunks,
decodes the chunks into members and a score, compiles the movie's Lingo into
JavaScript, and then plays the score frame by frame, drawing each frame in the
browser.

## From bytes to a movie

A Director file is a container of chunks, each tagged with four letters:
`CASt` for a member, `VWSC` for the score, `Lscr` for a compiled script, and
so on. `Container` reads the three forms these files come in: RIFX, which the
Mac writes big-endian, XFIR, its little-endian twin from Windows, and the
compressed ("afterburned") form of either that Shockwave uses. It knows which
chunk belongs to which, but not what any of them mean.

`Movie` gives them meaning. It decodes each member (`members.js`, with
`bitmaps.js`, `texts.js`, `fonts.js`, `vectorShapes.js` and `swf.js` for the
media that needs more work) and reads the score (`Score.js`) and the movie's
settings (`config.js`). Shockwave movies don't keep their Lingo source, only
the compiled bytecode, so `Movie` decompiles it back into Lingo
(`lingo/bytecode.js`, `lingo/decompile.js`). From then on, every movie looks
the same to the rest of Restage, whatever form it came in.

Decoders keep what they don't understand as raw bytes rather than guessing at
it, which also lets Restage write movies back out: `editMovie.js` replaces,
adds and copies members, and publishes movies as Shockwave.

## From Lingo to JavaScript

Restage doesn't interpret Lingo, it compiles it. `lingo/tokenize.js` and
`lingo/parse.js` turn each script into a tree, and `lingo/compile.js` writes
that tree out as a JavaScript module with a source map, so errors point back at
the Lingo. `lingo/linkScripts.js` imports the modules and hands each its
environment: the Lingo values and operators of `lingo/values.js`, the
player's functions such as `sprite()`, `member()` and `the`, and the movie's
globals.

Lingo's values map onto JavaScript where they can. Integers and strings stay
numbers and strings, while floats, symbols, lists, points and rects get classes
of their own, because Lingo tells `2` apart from `2.0` and `#a` from `"a"`.

One thing JavaScript can't do directly is wait. Lingo handlers can loop until
the mouse goes up, and Director keeps drawing while they do. Handlers like that
compile to generators that yield on every pass of the loop, so the player can
draw a frame and pick them up again where they left off.

## Playing

`runtime/Player.js` is the movie as it plays. Each tick moves to the next frame,
sends Director's events in Director's order (`prepareMovie`, `beginSprite`,
`enterFrame`, `exitFrame` and the rest), and follows `go` and `play`.
`runtime/Sprite.js`, `runtime/Member.js` and `runtime/CastLib.js` are what
Lingo sees of sprites, members and casts. Xtras that movies relied on are
rebuilt in JavaScript: `FileIO.js` keeps the files a movie writes next to
itself in the browser's storage, and `Multiuser.js` speaks its protocol over a
WebSocket.

The player itself never touches the DOM. It calls `render()` when a frame is
done, and `Stage.js` draws it: one element per sprite, a canvas for bitmaps
and SVG for shapes and text, made again only when something its pixels depend
on changes. `sprites.js` works out where and how each sprite draws, inks and
colours included, and `paintStage.js` paints the elements into a canvas when
Lingo asks for the stage's pixels.

Flash members play inside their sprites through `runtime/FlashMovie.js`, which
runs their timelines, buttons and Flash 4 actions (`runtime/ActionScript.js`).
A Flash movie embedded in a page on its own plays the same way, on a
`FlashStage`.

## In the browser

The `player` folder connects all this to pages. `play.js` loads a movie and
gives the player its stage, sounds, files and network. `embed.js` finds the
`<embed>` and `<object>` tags of an old page and plays their movies in place of
the plugins. `windows.js` and `screen.js` reopen the page's popup windows the
way Netscape 4 drew them on Mac OS 9. `restage play` plays a movie in
`index.html`, with the movies and files next to it, through `serve.js`.

`src/serve.js` puts this in front of a whole site, for `restage serve` or a
server of its own. It answers the requests that are Restage's own: its modules,
the screen in place of pages opened directly, and nothing for the movies that
the browser would fetch for its missing plugins. Everything else it asks the
site for, adding Restage's style and script to the pages that come back.

## Measuring Director

Restage aims to behave like Director 8.5, not like a description of it. When a
question comes up (where a line's pixels go, what a button shows on hover, in
which order events arrive), the answer is measured in Director 8.5 running in
a Windows virtual machine, and the test that follows asserts what Director
did. Code comments say so where the behaviour isn't obvious.

That's why the tests run on files made by Director itself. `test/movies` holds
movies that small Lingo generators made in Director, as the README describes,
and the `.dcr` files that Director published of them. Flash tests use SWF
files written by `test/helpers/swf.js`, each checked in Director 8.5 before
its test relies on it.

Restage grew from a set of private works made with Director 7 to MX 2004.
Tests that play them live in `test/works`, which git ignores, and run only
where the works are. Nothing committed contains their Lingo, compiled output
or media.

## Modules

`src`:

- `Container.js`: the chunks of RIFX, XFIR and Shockwave files, read and
  written.
- `Movie.js`: a movie's members, score and settings.
- `Score.js`: frames, sprite channels and labels.
- `config.js`: the movie's settings, such as stage size, tempo and palette.
- `members.js`: members of every type, from their `CASt` chunks.
- `bitmaps.js`: bitmap pixels, in every depth and palette.
- `palettes.js`: Director's built-in palettes.
- `texts.js`: rich text, and laying out text in lines.
- `editing.js`: carets and selections in editable text, as the Mac's fields
  handled them.
- `fonts.js`: embedded fonts, with their bitmap strikes and outlines.
- `fontMetrics.js`: the metrics of the Mac's system fonts, for text in fonts
  that movies don't embed.
- `opentype.js`: embedded fonts written as OpenType, for the browser.
- `vectorShapes.js`: vector shape members.
- `swf.js`: Flash movies' characters, timelines and actions.
- `sprites.js`: where and how sprites draw, with their inks and colours.
- `matrix.js`: affine matrices, as Flash and the canvas use them.
- `Stage.js`: the stage in the browser, and Flash movies on their own.
- `paintStage.js`: the stage painted into a canvas, for Lingo to read.
- `editMovie.js`: movies changed and written back out, or published as
  Shockwave.
- `export.js`: members written out as files.
- `coverage.js`: which of the Lingo that movies use Restage provides.
- `serve.js`: old sites served with Restage playing their movies.
- `bytes.js`, `inflate.js`, `png.js`, `gif.js` and `wav.js`: reading bytes,
  zlib, and writing images and sounds.

`src/lingo`:

- `tokenize.js` and `parse.js`: Lingo source into a tree.
- `compile.js`: that tree into JavaScript.
- `linkScripts.js`: the compiled scripts loaded and given their environment.
- `values.js`: Lingo's values and operators.
- `names.js`: Director's built-in names, as Director 8 spells them.
- `bytecode.js`, `decompile.js` and `assemble.js`: Director's compiled
  scripts, read, turned back into Lingo, and written.

`src/runtime`:

- `Player.js`: the playing movie and its frame loop.
- `Sprite.js`, `Member.js` and `CastLib.js`: sprites, members and casts as
  Lingo sees them.
- `FlashMovie.js` and `ActionScript.js`: Flash members playing, with their
  actions.
- `FileIO.js` and `Multiuser.js`: the Xtras of those names.

`player`: the pages and scripts that play movies in the browser. `bin`: the
`restage` command, and `font-metrics.js`, which measures the Mac's system
fonts for `fontMetrics.js`.
