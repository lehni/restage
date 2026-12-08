import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const home = homedir()
const vectorama = join(home, 'Projects/Vectorama/vectorama_pres/Director')
const lego = join(home, 'Work/2000/Lego Font Creator')
const rubik = join(home, 'Work/2000/Rubik Maker')
const fever = join(home, 'Work/2001/Fever Nightmare Generator')
const features = join(home, 'Work/1999')
const reference = join(home, 'Projects/Vectorama/vectorama.org')
const site = join(home, 'Projects/Vectorama/Jetty/www')

// The works Restage is built against. Private files, local to this machine.
export const corpus = {
  playground: join(vectorama, 'playground.dir'),
  history: join(vectorama, 'history.dir'),
  legoProjector: join(lego, 'lego_projector.dir'),
  legoFlash: join(lego, 'lego.dir'),
  legoShockwave: join(lego, 'lego_shockwave.dir'),
  rubik: join(rubik, 'Rubik Maker.dir'),
  rubikShockwave: join(rubik, 'Rubik Maker shockwave.dir'),
  // The 2000–2001 saves are all XFIR, the MX 2004 re-saves are RIFX:
  legoMx2004: join(lego, 'lego_projector_MX_2004.dir'),
  rubikMx2004: join(rubik, 'Rubik Maker_MX_2004.dir'),
  // The last version, published in March 2005:
  rubik2005: join(rubik, 'Rubik Maker_2005.dir'),
  // The version in the screenshot below, with its "save as eps" button:
  legoEps: join(lego, 'lego_projector_eps.dir'),
  // Director 8.5, with a single movie script:
  fever: join(fever, 'fever final 8.5.dir'),
  // Director 7, with Macromedia's library behaviors:
  autobahn: join(features, 'feature (autobahn)/feature.dir'),
  playDesign: join(features, 'feature (play design!)/feature.dir')
}

// Casino Fontwatch from scratchdisk.com, a Flash 5 movie whose cells are
// buttons in clips that stop on their first frame:
export const fontwatch = join(
  home,
  'Development/Helma/scratchdisk/files/152.swf'
)

// The site's own help, a Flash 4 movie with bitmaps:
export const help = join(site, 'help.swf')

// The admin's library editor, a Flash 4 movie that loads an item into a clip,
// and one of the items it loads:
export const libraryEditor = join(site, 'admin/edit.swf')
export const libraryItem = join(site, 'items/466.swf')

// A sketch whose 3D ConvexHull source has a stray parenthesis that
// Director compiled around:
export const rubik3d2 = join(rubik, '3d2.dir')

// A sketch whose line doesn't scale with its sprite:
export const feverMouse = join(fever, 'Mouse 3.dir')

// A sketch with an Illustrator file in a text member, longer than Paige
// keeps in one section:
export const legoImport = join(lego, 'test.dir')

// The history as the site published it, saved as Shockwave:
export const historyShockwave = join(site, 'history.dcr')
export const playgroundShockwave = join(site, 'playground.dcr')

// What Director's Publish made of lego_shockwave.dir in 2000, of Rubik
// Maker.dir in 2001 and of its MX 2004 re-save:
export const legoShockwavePublished = join(lego, 'lego_shockwave.dcr')
export const rubikPublished = join(rubik, 'rubik_maker.dcr')
export const rubikMx2004Published = join(rubik, 'Rubik Maker_MX_2004.dcr')

// Lego Font Creator running, 640 × 480:
export const specimen = join(lego, 'specimen.gif')

// What the Python tools wrote for the playground, to compare against:
export const pythonBitmaps = join(reference, 'assets/bitmaps')
export const pythonScripts = join(reference, 'exports/playground/scripts')

export function readMovie(key) {
  return new Uint8Array(readFileSync(corpus[key]))
}
