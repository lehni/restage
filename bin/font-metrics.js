#!/usr/bin/env node
// Write the metrics of the Mac's system fonts to src/fontMetrics.js, for the
// text that movies leave to fonts they don't embed. Run it on a Mac.
import { writeFileSync } from 'node:fs'
import * as fontkit from 'fontkit'

const fonts = '/System/Library/Fonts'
const supplemental = `${fonts}/Supplemental`
const files = {
  'Helvetica': `${fonts}/Helvetica.ttc`,
  'Geneva': `${fonts}/Geneva.ttf`,
  'Times': `${fonts}/Times.ttc`,
  'Courier': `${fonts}/Courier.ttc`,
  'Monaco': `${fonts}/Monaco.ttf`,
  'Arial': `${supplemental}/Arial.ttf`,
  'Times New Roman': `${supplemental}/Times New Roman.ttf`,
  'Courier New': `${supplemental}/Courier New.ttf`,
  'Verdana': `${supplemental}/Verdana.ttf`,
  'Georgia': `${supplemental}/Georgia.ttf`,
  'Tahoma': `${supplemental}/Tahoma.ttf`,
  'Trebuchet MS': `${supplemental}/Trebuchet MS.ttf`,
  'Comic Sans MS': `${supplemental}/Comic Sans MS.ttf`,
  'Impact': `${supplemental}/Impact.ttf`
}

const entries = Object.entries(files).map(([name, file]) => {
  const opened = fontkit.openSync(file)
  // Collections hold the regular style first:
  const { unitsPerEm, hhea } = opened.fonts?.[0] ?? opened
  const metrics = [hhea.ascent, -hhea.descent, hhea.lineGap].map(value =>
    Number((value / unitsPerEm).toFixed(4))
  )
  return `  '${name.toLowerCase()}': [${metrics.join(', ')}]`
})

writeFileSync(
  new URL('../src/fontMetrics.js', import.meta.url),
  `// The ascent, descent and line gap of the Mac's system fonts, in ems, as
// written by bin/font-metrics.js:
export const fontMetrics = {
${entries.join(',\n')}
}
`
)
