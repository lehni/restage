import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { decodeBitmap } from './bitmaps.js'
import { encodePng } from './png.js'

// Media files go into one folder per cast library:
// <cast>/scripts/*.lingo, <cast>/bitmaps/*.png, <cast>/flash/*.swf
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

  const cast = []
  for (const member of members) {
    const { source, swf, ...entry } = member
    // Leftover members without a slot have no media of their own:
    if (member.slot !== null) {
      if (source !== undefined) {
        entry.file = writeMedia(
          member, 'scripts', 'lingo', Buffer.from(source, 'latin1')
        )
      } else if (member.type === 'bitmap' && member.width && member.height) {
        entry.file = writeMedia(
          member, 'bitmaps', 'png', await encodePng(decodeBitmap(movie, member))
        )
      } else if (swf) {
        entry.file = writeMedia(member, 'flash', 'swf', swf)
      }
    }
    cast.push(entry)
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
  writeJson(join(directory, 'cast.json'), cast)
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
