import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { decodeBitmap } from './bitmaps.js'
import { compileScripts } from './lingo/compile.js'
import { writeFont } from './opentype.js'
import { encodePng } from './png.js'
import { encodeWav } from './wav.js'

// Media files go into one folder per cast library:
// <cast>/scripts/*.lingo, <cast>/bitmaps/*.png, <cast>/flash/*.swf,
// <cast>/fonts/*.otf, <cast>/sounds/*.wav or *.mp3
export async function exportMovie(movie, directory, { file = '' } = {}) {
  const { container, config, members } = movie
  const casts = container.casts.map(({ number, name, path }) => ({
    number,
    name,
    path,
    folder: `${number}-${getFileName(name, 'cast')}`
  }))
  const writeMedia = (member, folder, extension, data) => {
    const cast = casts[member.castLib - 1]
    const file = join(
      cast.folder,
      folder,
      `${String(member.slot).padStart(4, '0')}-${
        getFileName(member.name, member.type)
      }.${extension}`
    )
    mkdirSync(join(directory, cast.folder, folder), { recursive: true })
    writeFileSync(join(directory, file), data)
    return file
  }

  // Scripts compile together, so each comes with its compiled JS. A movie
  // whose Lingo doesn't compile still exports its media:
  const scripts = members.filter(member => member.source !== undefined)
  const compiledByMember = new Map()
  try {
    for (const [index, compiled] of compileScripts(scripts).entries()) {
      compiledByMember.set(scripts[index], compiled)
    }
  } catch (error) {
    console.warn(`Unable to compile the scripts: ${error.message}`)
  }

  const entries = []
  for (const member of members) {
    const { source, swf, font, samples, mp3, ...entry } = member
    // Leftover members without a slot have no media of their own:
    if (member.slot !== null) {
      if (source !== undefined) {
        entry.file = writeMedia(member, 'scripts', 'lingo', source)
        if (compiledByMember.has(member)) {
          const { code, map } = compiledByMember.get(member)
          const name = basename(entry.file, '.lingo')
          writeMedia(
            member,
            'scripts',
            'js',
            `${code}//# sourceMappingURL=${name}.js.map\n`
          )
          writeMedia(
            member,
            'scripts',
            'js.map',
            JSON.stringify({ ...map, sources: [basename(entry.file)] })
          )
        }
      } else if (member.type === 'bitmap' && member.width && member.height) {
        entry.file = writeMedia(
          member, 'bitmaps', 'png', await encodePng(decodeBitmap(movie, member))
        )
      } else if (swf) {
        entry.file = writeMedia(member, 'flash', 'swf', swf)
      } else if (font) {
        entry.file = writeMedia(
          member, 'fonts', 'otf', writeFont(font, member.name)
        )
      } else if (samples) {
        entry.file = writeMedia(member, 'sounds', 'wav', encodeWav(member))
      } else if (mp3) {
        entry.file = writeMedia(member, 'sounds', 'mp3', mp3)
      }
    }
    entries.push(entry)
  }

  writeJson(join(directory, 'movie.json'), {
    schema: 1,
    source: basename(file),
    codec: container.codec,
    endianness: container.isLittleEndian ? 'little' : 'big',
    config,
    casts: casts.map(({ folder, ...cast }) => cast),
    memberCount: members.length
  })
  writeJson(join(directory, 'cast.json'), entries)
  writeJson(join(directory, 'score.json'), movie.score)
}

function writeJson(file, data) {
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
}

function getFileName(name, fallback) {
  // Keep letters, digits, '-' and '_', turn the rest into '_', as the
  // Python exporter did:
  const safe = name
    .replace(/[^\p{L}\p{N}\-_ ]/gu, '_')
    .trim()
    .replaceAll(' ', '_')
    .slice(0, 60)
  return safe || fallback
}
