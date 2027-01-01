import type { Bench, Brush, Shape } from './craftCanvas'
import { blend, css, isLight, type Ink, type Rgb } from './ink'
import { mixInto, ramp, shadePicture } from './picture'
import { finest, outline, stepped, tall } from './shapes'

const SUNSET: Readonly<Record<'dark' | 'light', readonly Rgb[]>> = {
  dark: [[255, 214, 110], [255, 140, 82], [240, 84, 122], [176, 72, 190]],
  light: [[226, 128, 16], [214, 74, 48], [176, 28, 86], [110, 40, 140]]
}
const STRIPED = { wide: 1.6, tall: 24, loose: 60, whole: 0.85 } as const
const STEPS = 5
const SUN_BANDS = 7
const LINE = 1.3
const PERIOD = 9
const HORIZON = 0.42
const SURFACE_FAILED = '노을 무늬를 만들지 못했습니다.'
const skies = new WeakMap<Bench, { plain: CanvasPattern; striped: CanvasPattern }>()

const gapAt = (down: number): number => 0.6 + 3.2 * (down - HORIZON) / (1 - HORIZON)
const colorsOf = ({ inks: { ground } }: Bench): readonly Rgb[] => SUNSET[isLight(ground) ? 'light' : 'dark']

function colorAt(colors: readonly Rgb[], down: number): Rgb {
  const spot = ramp(down, 0.06, 0.94) * (colors.length - 1)
  const from = Math.min(colors.length - 2, Math.floor(spot))
  return blend(colors[from], colors[from + 1], spot - from)
}

function sky(bench: Bench, striped: boolean): CanvasPattern {
  const { g, grid: { unit, device, origin: [x, y] }, height } = bench
  const tall = Math.max(1, Math.round(height / unit * device))
  const image = new OffscreenCanvas(2, tall)
  const sheet = image.getContext('2d')
  if (!sheet) throw new Error(SURFACE_FAILED)
  const shade = sheet.createLinearGradient(0, tall * 0.06, 0, tall * 0.94)
  const colors = colorsOf(bench)
  colors.forEach((color, index) => { shade.addColorStop(index / (colors.length - 1), css(color)) })
  sheet.fillStyle = shade
  sheet.fillRect(0, 0, 2, tall)
  if (striped) {
    const long = height / unit
    for (let y = Math.ceil(long * HORIZON / PERIOD) * PERIOD; y <= long; y += PERIOD) sheet.clearRect(0, Math.round(y * device), 2, Math.max(1, Math.round(gapAt(y / long) * device)))
  }
  const pattern = g.createPattern(image, 'repeat-x')
  if (!pattern) throw new Error(SURFACE_FAILED)
  pattern.setTransform(new DOMMatrix().translateSelf(x, y).scaleSelf(unit / device, height / tall))
  return pattern
}

function sunset(bench: Bench, striped: boolean): CanvasPattern {
  const known = skies.get(bench) ?? { plain: sky(bench, false), striped: sky(bench, true) }
  skies.set(bench, known)
  return striped ? known.striped : known.plain
}

const glowing = ({ tinted }: Bench, { role, depth }: Ink): boolean => !tinted && (role === 'accent' || (role === 'ink' && depth > 0.5))

function striped({ height, grid: { unit } }: Bench, shape: Shape): boolean {
  const long = tall(shape)
  return finest(shape) >= STRIPED.wide * unit && shape.parts.every(({ height: high }) => high >= STRIPED.tall * unit) && long >= (shape.loose ? STRIPED.loose : STRIPED.tall) * unit && long < height * STRIPED.whole
}

function faded(bench: Bench, alpha: number, paint: () => void): void {
  const { g } = bench
  const before = g.globalAlpha
  g.globalAlpha = before * alpha
  paint()
  g.globalAlpha = before
}

export const synth: Brush = {
  fill(bench, shape, ink) {
    const { g } = bench
    if (!glowing(bench, ink)) { g.fillStyle = css(ink.rgb, ink.alpha); g.fill(shape.path); return }
    faded(bench, ink.alpha, () => { g.fillStyle = sunset(bench, striped(bench, shape)); g.fill(shape.path) })
  },
  stroke(bench, shape, ink, width) {
    const { g } = bench
    if (!glowing(bench, ink)) { outline(g, shape, css(ink.rgb, ink.alpha), width); return }
    faded(bench, ink.alpha, () => { g.strokeStyle = sunset(bench, false); g.lineWidth = width * LINE; g.stroke(shape.path) })
  },
  wash(bench, shape, fade) { stepped(bench, shape, fade, { bands: SUN_BANDS }) },
  seam(bench, { top, bottom }, ink) {
    if (!glowing(bench, { ...ink, depth: 1 })) return css(ink.rgb, ink.alpha)
    return css(colorAt(colorsOf(bench), ((top + bottom) / 2 - bench.grid.origin[1]) / bench.height), ink.alpha)
  },
  letter: (_, { rgb, alpha }) => css(rgb, alpha),
  develop(bench, image) {
    const { inks: { ground }, height, grid: { unit } } = bench
    const colors = colorsOf(bench)
    const long = height / unit
    const rows = Array.from({ length: image.height }, (_, row) => {
      const down = row / image.height
      return { color: colorAt(colors, down), gap: down >= HORIZON && down * long % PERIOD < gapAt(down) }
    })
    shadePicture(bench, image, ({ out, sharp }) => (tone, _x, y) => {
      const { color, gap } = rows[Math.floor(y * sharp)]
      mixInto(out, ground, color, Math.ceil(ramp(tone, 0.02, 0.42) * STEPS) / STEPS * (gap ? 0.18 : 1))
    })
  }
}
