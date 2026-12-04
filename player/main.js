import { Movie } from '../src/Movie.js'
import { Stage } from '../src/Stage.js'

const response = await fetch('movie.dir')
const movie = new Movie(new Uint8Array(await response.arrayBuffer()))
new Stage(movie, document.getElementById('stage')).drawFrame(1)
