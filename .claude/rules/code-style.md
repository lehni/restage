# Code style

Write Restage code with the `juerg-code-style` skill. Prettier with Penere
formats it and ESLint checks it, with the settings of dito.js and Paper.js
(`pnpm prettier`, `pnpm eslint`). On top of the skill:

## Names

- **Lingo's names stay Lingo's.** What compiled scripts reach by name keeps
  Director 8's spelling, even where it breaks the rules below: the functions
  of the environment that `define()` takes (`sprite`, `member`, `castLib`,
  `rollOver`, `go`, `cursor`, `the`), the properties and methods of
  `Sprite`, `Member` and `CastLib` (`locZ`, `regPoint`, `memberNum`),
  and the built-ins in `values.js` (`getaProp`, `voidP`). An environment
  function does no work of its own: it hands off to a player method named by
  the rules, `sprite: channel => this.getSprite(channel)`.
- **Restage's own functions start with a verb:** `read*` interprets bytes
  (`readFrames()`, `readConfig()`), `decode*` turns media into pixels or
  values (`decodeBitmap()`), `parse*` reads text (`parseScript()`),
  `compile*` writes JS, `create*` makes objects and DOM nodes, `get*`
  derives or looks up, `send*` delivers events. Predicates are `is*`,
  `has*` and `should*`.
- **Director's words for Director's things:** `channel`, `frame`, `span`,
  `castLib`, `slot`, `member`, `ink`, `regPoint`. Chunk tags keep their
  four letters as strings (`'BITD'`, `'CASt'`).
- **Members come in three shapes,** named apart: `member` is a decoded
  member record from the disassembler, a `Member` is its Lingo object at
  runtime (`Member.get(movie, member)`), and a `{ castLib, slot }` pair that
  points at one is a `memberRef`. Score records and sprite state keep
  Director's field name for it, `member`.
- **Lingo values** are plain JS values where JS has them (numbers, strings)
  and classes named as Lingo names them (`Point`, `Rect`, `Color`,
  `PropList`). The `Lingo` prefix is only for names JS already has
  (`LingoSymbol`).

## Private works

Committed files never contain the works' Lingo, its compiled output or
their media. Tests that load a work go in the git-ignored `test/works/`;
committed tests use fixtures written for them.
