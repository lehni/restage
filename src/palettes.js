// Director's built-in palettes, as shown in its Color Palettes window, by
// their ids: -1 is System Mac, -3 grayscale, -8 Web 216, -102 System Windows
// D5. We only carry the palettes the works use.
const builtInPalettes = {
  [-1]: {
    256: getSystemMacPalette()
  },
  [-8]: {
    // The cube of web colours, then black:
    256: Uint8Array.from([...getColorCube().flat(), ...new Array(120).fill(0)])
  },
  [-3]: {
    // Index 0 is white, 255 black:
    256: Uint8Array.from({ length: 768 }, (_, i) => 255 - Math.floor(i / 3))
  },
  [-102]: {
    256: parseHex(
      'ffffff00ffffff00ff0000ffffff0000ff00ff0000808080a0a0a4fffbf0333333' +
      '996600336633003399cc00ff880000ffcc66ff99ccddddddff9900ff66ffff66cc' +
      'ff6699ff6666ff6633ff6600ff33ffff33ccff3399ff3366ff3333ff3300ff00cc' +
      'ff0099ff0066ff0033ccffffccffccccff99ccff66ccff33ccff00ccccffcccccc' +
      'cccc99cccc66cccc33cccc00cc99ffcc99cccc9999cc9966cc9933cc9900cc66ff' +
      'cc66cccc6699cc6666cc6633cc6600cc33ffcc33cccc3399cc3366cc3333cc3300' +
      'd408ffcc00cccc0099cc0066cc0033cc000099ffff99ffcc99ff9999ff6699ff33' +
      '99ff0099ccff99cccc99cc9999cc6699cc3399cc009999ff9999cc999999999966' +
      '9999339999009966ff9966cc996699996666996633a166009933ff9933cc993399' +
      '9933669933339933009900ff9900cc99009999006699003399000066ffff66ffcc' +
      '66ff9966ff6666ff3366ff0066ccff66cccc66cc9966cc6666cc3366cc006699ff' +
      '6699cc6699996699666699336699006666ff6666cc666699666666666633666600' +
      '6633ff6633cc6633996633666633336633006600ff6600cc660099660066660033' +
      '66000033ffff33ffcc33ff9933ff6633ff3333ff0033ccff33cccc33cc9933cc66' +
      '33cc3333cc003399ff3399cc3399993399663399333399003366ff3366cc336699' +
      '336666336e333366003333ff3333cc33339933336633333b3333003300ff3300cc' +
      '33009933006633003333000000ffcc00ff9900ff6600ff3300ccff00cccc00cc99' +
      '00cc6600cc3300cc000099ff0099cc0099990099660099330099000066ff0066cc' +
      '0066990066660066330066000033ff0033cc0033a10033660033330033000000cc' +
      '000099000066000033ee0000dd0000aa0000900000770000550000440000220000' +
      '11000000ee0000dd0000aa000088000077000055000044000022000011000000ee' +
      '0000dd0000aa000088000077000055000044000022000011222230ff9999ffccff' +
      '99d4ff99d499ffff99f0f0f0a6c8f0c0dcc0c0c0c0008080800080000080808000' +
      '008000800000000000'
    ),
    // Measured in Director 8.5, whose half levels are 127 and 191:
    16: parseHex(
      'ffffff00ffffff00ff0000ffffff0000ff00ff00007f7f7fc0c0c000bfbfbf00bf' +
      '0000bfbfbf0000bf00bf0000000000'
    )
  }
}

// 2-bit bitmaps always use these four grays, whatever their palette says:
const grayscale4 = parseHex('ffffffaaaaaa555555000000')

// Palettes are RGB triples, 256 of them for 8-bit bitmaps, 16 for 4-bit and 4
// for 2-bit ones:
export function getPalette(movie, { id }, depth = 8) {
  const size = 1 << depth
  const palette =
    size === 4
      ? grayscale4
      : id > 0
        ? size === 256 && readMemberPalette(movie, movie.getMember(id))
        : builtInPalettes[id]?.[size]
  if (palette) {
    return palette
  } else {
    throw new Error(`Unsupported palette: '${id}' for ${depth}-bit.`)
  }
}

// Bitmap members and the movie config store a built-in palette's id plus one,
// System Mac (-1) as 0:
export function getPaletteId(storedId) {
  return storedId <= 0 ? storedId - 1 : storedId
}

// The Mac's 256 colours: a cube of six levels per channel from white, without
// black, then ten-step ramps of red, green, blue and gray, then black:
function getSystemMacPalette() {
  const ramp = [238, 221, 187, 170, 136, 119, 85, 68, 34, 17]
  const colors = getColorCube()
  colors.pop()
  for (const channel of [0, 1, 2]) {
    colors.push(
      ...ramp.map(value => [0, 1, 2].map(i => (i === channel ? value : 0)))
    )
  }
  colors.push(...ramp.map(value => [value, value, value]), [0, 0, 0])
  return Uint8Array.from(colors.flat())
}

// Six levels per channel from white to black, red changing slowest:
function getColorCube() {
  const levels = [255, 204, 153, 102, 51, 0]
  return levels.flatMap(red =>
    levels.flatMap(green => levels.map(blue => [red, green, blue]))
  )
}

function readMemberPalette(movie, member) {
  // CLUT entries are three big-endian 16-bit channels, of which we use the
  // high bytes:
  if (member?.type === 'palette') {
    const clut = movie.container.getChild(member.index, 'CLUT')
    const palette = new Uint8Array(768)
    for (let i = 0; i * 6 < clut.length && i < 256; i++) {
      palette[i * 3] = clut[i * 6]
      palette[i * 3 + 1] = clut[i * 6 + 2]
      palette[i * 3 + 2] = clut[i * 6 + 4]
    }
    return palette
  } else {
    return null
  }
}

function parseHex(hex) {
  return Uint8Array.from(hex.match(/../g), byte => parseInt(byte, 16))
}
