import type { Bench, Brush, Shape } from './craftCanvas'
import { css, isLight, type Ink, type Rgb } from './ink'
import { covered, mixInto, ramp, shadePicture } from './picture'
import { banded, outline, partsPath, slender, strength, tiny } from './shapes'
import { hatch } from './tiles'

const SOLID = 0.8
const BARE = 0.03
const TINY = 13
const SLENDER = 5
const OUTLINED = 0.16
const LINE = 1.8
const THINNEST = 0.6
const OUTLINE = 1.2
const RESTING = 0.35
const SHADOWED = 0.25
const HATCH_PITCH = 4.5
const PICTURE = { bare: 0.03, solid: 0.5 } as const

const colorOf = ({ inks, tinted }: Bench, { rgb }: Ink): Rgb => tinted ? rgb : inks.accent

function shrunken(shape: Shape, tone: number): Path2D {
  const share = Math.min(1, 0.1 + Math.min(1, tone * 8) * 0.12 + 0.9 * Math.sqrt(tone))
  return partsPath(shape.parts, (path, { kind, x, y, width, height }) => {
    const [wide, high] = [width <= height * 2 ? width * share : width, height <= width * 2 ? height * share : height]
    if (kind === 'rect') { path.rect(x + (width - wide) / 2, y + (height - high) / 2, wide, high); return }
    path.moveTo(x + width / 2 + wide / 2, y + height / 2)
    path.arc(x + width / 2, y + height / 2, wide / 2, 0, Math.PI * 2)
  })
}

export const akira: Brush = {
  fill(bench, shape, ink) {
    const { g, grid } = bench
    const tone = strength(ink)
    if (tone < BARE) return
    const color = colorOf(bench, ink)
    g.fillStyle = css(color)
    const small = tiny(shape, TINY * grid.unit) || slender(shape, SLENDER * grid.unit)
    const resting = ink.role === 'ink' && ink.alpha >= SOLID && shape.loose && !isLight(bench.inks.ground) && !bench.tinted
    if (resting && ink.depth < SHADOWED) return
    if (tone >= SOLID && !resting) { g.fill(shape.path); return }
    if (small) { g.fill(shrunken(shape, tone)); return }
    g.fillStyle = hatch(g, grid, color, resting ? tone * RESTING : tone)
    g.fill(shape.path)
    if (tone >= OUTLINED) outline(g, shape, css(color), OUTLINE * grid.unit)
  },
  stroke(bench, shape, ink, width) {
    const { g, grid: { unit } } = bench
    const tone = strength(ink)
    if (tone < BARE) return
    outline(g, shape, css(colorOf(bench, ink)), Math.max(THINNEST * unit * Math.min(1, 0.15 + tone * 2.2), width * LINE * (0.25 + 0.75 * tone)))
  },
  wash(bench, shape, fade) {
    const { g, grid, inks } = bench
    banded(bench, shape, fade, (tone) => tone >= SOLID ? css(inks.accent) : hatch(g, grid, inks.accent, tone))
  },
  letter: (bench, ink) => ink.role === 'ground' ? css(ink.rgb, ink.alpha) : css(colorOf(bench, ink), Math.min(1, ink.alpha * 1.15 + 0.1)),
  develop(bench, image) {
    const { inks: { ground, accent } } = bench
    shadePicture(bench, image, ({ out, sharp }) => (tone, x, y) => {
      const along = (x + y) * Math.SQRT1_2 / HATCH_PITCH
      const away = Math.abs(along - Math.round(along)) * HATCH_PITCH
      const dark = ramp(tone, PICTURE.bare, PICTURE.solid)
      mixInto(out, ground, accent, dark <= 0 ? 0 : covered(dark * HATCH_PITCH / 2 - away + dark * 0.3, sharp))
    })
  }
}
