import type { Brush } from './craftCanvas'
import { css } from './ink'
import { mixInto, ramp, shadePicture } from './picture'
import { banded, finest, outline } from './shapes'
import { BAYER_CELL, bayer, bayerAt } from './tiles'

const SOLID = 0.94
const BARE = 0.03
const FINEST = 1.2

export const dither: Brush = {
  fill({ g, grid, tinted }, shape, { rgb, alpha, swatch }) {
    if (alpha < BARE) return
    const fine = finest(shape) < BAYER_CELL * 2 * grid.unit
    g.fillStyle = alpha >= SOLID || (fine && alpha > 0.4) ? css(rgb) : bayer(g, grid, tinted ? rgb : swatch, Math.max(alpha, 1 / 16))
    g.fill(shape.path)
  },
  stroke({ g, grid: { unit } }, shape, { rgb, alpha }, width) {
    if (alpha < BARE) return
    const thick = Math.max(width, FINEST * unit)
    const gap = Math.min(5, Math.round(1 / Math.max(alpha, 0.12)) - 1)
    g.save()
    if (gap > 0) g.setLineDash([BAYER_CELL * unit, BAYER_CELL * gap * unit])
    if (gap > 0) g.lineCap = 'butt'
    outline(g, shape, css(rgb), thick)
    g.restore()
  },
  wash(bench, shape, fade) {
    const { g, grid, inks } = bench
    banded(bench, shape, fade, (tone) => tone >= SOLID ? css(inks.ink) : bayer(g, grid, inks.accent, tone))
  },
  letter: (_, { rgb, alpha }) => css(rgb, alpha),
  develop(bench, image) {
    const { inks: { ground, accent, ink } } = bench
    shadePicture(bench, image, ({ out }) => (tone, x, y) => {
      const spot = bayerAt(Math.floor(x / BAYER_CELL), Math.floor(y / BAYER_CELL))
      const [low, high] = [ramp(tone, 0.02, 0.4), ramp(tone, 0.4, 0.85)]
      mixInto(out, low > spot ? accent : ground, ink, high > spot ? 1 : 0)
    })
  }
}
