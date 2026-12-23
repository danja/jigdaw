// src/visual/Shapes.js
//
// The shapes a video can have. Each is drawn at one size and enlarged to the other, since the pictures are soft and it is less than half the work.
export const SHAPES = {
  wide: { label: 'Wide', drawn: [1280, 720], made: [1920, 1080] },
  square: { label: 'Square', drawn: [960, 960], made: [1080, 1080] },
  upright: { label: 'Upright', drawn: [720, 1280], made: [1080, 1920] }
}

/** The picture of this shape with as many pixels as one of `width` by `height`. */
export function shaped (shape, [width, height]) {
  const [across, down] = SHAPES[shape].made
  const side = Math.sqrt(width * height / (across * down))
  return [Math.round(across * side), Math.round(down * side)]
}
