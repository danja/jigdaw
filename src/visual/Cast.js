// src/visual/Cast.js
//
// What the looks that remember things have in common. Such a look has a `begin(random, wide)`, which makes its cast: whatever it has to
// remember from one picture to the next. `draw` finds it in `s.cast`, with `s.dt`, the seconds since the last picture, and `s.random`,
// numbers from 0 to 1 that come from the seed. The rest is as Looks.js says.

/** True once at each hit, and not again for a quarter of a second. `cast.wait` is what is left of that. */
export function kicked (cast, s) {
  cast.wait -= s.dt
  if (cast.wait > 0 || s.hit < 0.3) return false
  cast.wait = 0.25
  return true
}

/** Lower the life of each of `things` and leave out the ones that are over. */
export const living = (things, dt) => things.filter(thing => (thing.life -= dt) > 0)

export const any = list => random => list[Math.floor(random() * list.length)]
