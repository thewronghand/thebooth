import type { Bench, Brush, Shape } from './craftCanvas'
import { css, isLight, type Ink, type Rgb } from './ink'
import { covered, dotAway, ramp, shadePicture } from './picture'
import { banded, outline, slender, strength, tiny } from './shapes'
import { HALFTONE_PITCH, halftone } from './tiles'

const SOLID = 0.84
const BARE = 0.03
const TINY = 13
const SLENDER = 4.5
const UNDER = 0.3
const BOLDER = 1.25
const SHIFT = [1.9, 1.3] as const
const PINK_TURN = 28
const LINE = 1.25

const blueOf = ({ inks, tinted }: Bench, { rgb }: Ink): Rgb => tinted ? rgb : inks.plate
const overprint = ({ inks: { ground } }: Bench): GlobalCompositeOperation => isLight(ground) ? 'multiply' : 'screen'

function pinkPlate(bench: Bench, paint: () => void): void {
  const { g, grid: { unit } } = bench
  g.save()
  g.translate(SHIFT[0] * unit, SHIFT[1] * unit)
  g.globalCompositeOperation = overprint(bench)
  paint()
  g.restore()
}

function plate({ g, grid }: Bench, shape: Shape, color: Rgb, tone: number, turn = 0): void {
  g.fillStyle = tone >= SOLID ? css(color) : tiny(shape, TINY * grid.unit) || slender(shape, SLENDER * grid.unit) ? css(color, 0.35 + 0.65 * tone) : halftone(g, grid, color, tone, turn)
  g.fill(shape.path)
}

export const riso: Brush = {
  fill(bench, shape, ink) {
    const tone = strength(ink)
    if (tone < BARE) return
    if (ink.role !== 'accent') { plate(bench, shape, blueOf(bench, ink), tone); return }
    plate(bench, shape, blueOf(bench, { ...ink, rgb: bench.inks.plate }), UNDER * tone)
    pinkPlate(bench, () => { plate(bench, shape, bench.inks.accent, tone * BOLDER, PINK_TURN) })
  },
  stroke(bench, shape, ink, width) {
    const { g, grid: { unit } } = bench
    const tone = strength(ink)
    if (tone < BARE) return
    const thick = width * LINE
    if (ink.role !== 'accent') { outline(g, shape, css(blueOf(bench, ink), Math.min(1, tone * 1.1)), thick); return }
    outline(g, shape, css(bench.inks.plate, 0.7 * tone), Math.min(thick, 1.2 * unit))
    pinkPlate(bench, () => { outline(g, shape, css(bench.inks.accent, tone), thick) })
  },
  wash(bench, shape, fade) {
    const { g, grid, inks } = bench
    banded(bench, shape, fade, (tone) => tone >= SOLID ? css(inks.plate) : halftone(g, grid, inks.plate, tone))
    pinkPlate(bench, () => { banded(bench, shape, fade, (tone) => halftone(g, grid, inks.accent, tone * tone * 0.9, PINK_TURN)) })
  },
  seam: (bench, _, ink) => css(blueOf(bench, ink), ink.alpha),
  letter: (_, { rgb, alpha }) => css(rgb, alpha),
  develop(bench, image) {
    const { inks: { ground, plate: sheet, accent } } = bench
    const dark = overprint(bench) === 'screen'
    const turn = (45 + PINK_TURN) * Math.PI / 180
    const pinkTurn = [Math.cos(turn), Math.sin(turn)] as const
    const pitch = HALFTONE_PITCH * Math.SQRT1_2
    shadePicture(bench, image, ({ out, sharp }) => (tone, x, y) => {
      const [low, high] = [ramp(tone, 0.03, 0.42), ramp(tone, 0.2, 0.65)]
      const blue = low <= 0 ? 0 : covered(Math.sqrt(low) * pitch * 0.74 - dotAway(x, y, pitch, [Math.SQRT1_2, Math.SQRT1_2]), sharp) * (1 - high * 0.55)
      const pink = high <= 0 ? 0 : covered(Math.sqrt(high) * pitch * 0.74 - dotAway(x - SHIFT[0], y - SHIFT[1], pitch, pinkTurn), sharp)
      for (let channel = 0; channel < 3; channel++) {
        const under = ground[channel] + (sheet[channel] - ground[channel]) * blue
        const over = dark ? 255 - (255 - under) * (255 - accent[channel]) / 255 : under * accent[channel] / 255
        out[channel] = under + (over - under) * pink
      }
    })
  }
}
