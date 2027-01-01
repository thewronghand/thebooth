import type { Bench, Brush, Native, Part, Shape } from './craftCanvas'
import { blend, css, type Ink, type Rgb } from './ink'
import { mixInto, ramp, shadePicture } from './picture'
import { least, outline, partsPath, stepped, tiny } from './shapes'

const ROUNDEST = 7
const GLOSSY = 5
const PUFF = 2.1
const TUBE = 2.2
const WHITE: Rgb = [255, 255, 255]
const BIG = 26
const UPRIGHT = 1.8
const DENSER = 0.72
const LAYERS = 4
const BALL_BANDS = 40
const GRAIN = 4.5
const DEEP: Rgb = [70, 20, 40]

const colorOf = ({ inks, tinted }: Bench, { rgb, role, depth }: Ink): Rgb => tinted || role !== 'ink' ? rgb : blend(rgb, inks.accent, 0.45 * depth)

function gloss(g: Native, parts: readonly Part[], unit: number, alpha: number): void {
  const shiny = parts.filter(({ width, height }) => Math.min(width, height) >= GLOSSY * unit)
  if (shiny.length === 0) return
  g.fillStyle = css(WHITE, 0.72 * alpha)
  g.fill(partsPath(shiny, (path, { kind, x, y, width, height }) => {
    if (kind === 'disc') {
      path.moveTo(x + width * 0.52, y + height * 0.24)
      path.ellipse(x + width * 0.36, y + height * 0.27, width * 0.17, height * 0.1, -0.5, 0, Math.PI * 2)
      return
    }
    if (height > width * UPRIGHT) {
      path.roundRect(x + width * 0.17, y + width * 0.4, width * 0.24, Math.max(width * 0.5, height * 0.6), width * 0.12)
      return
    }
    const inset = Math.min(width, height) * 0.2
    const tall = Math.min(height * 0.2, 5 * unit)
    path.roundRect(x + inset, y + inset * 0.5, width - inset * 2, tall, tall / 2)
  }))
}

function belly(g: Native, parts: readonly Part[], unit: number, alpha: number): void {
  const plump = parts.filter(({ width, height }) => Math.min(width, height) >= GLOSSY * unit)
  if (plump.length === 0) return
  g.fillStyle = css(DEEP, 0.2 * alpha)
  g.fill(partsPath(plump, (path, { kind, x, y, width, height }) => {
    const radius = kind === 'disc' ? width / 2 : Math.min(width / 2, height / 2, ROUNDEST * unit)
    const deep = Math.min(height * 0.3, 4 * unit)
    path.moveTo(x, y + height - radius)
    path.arc(x + radius, y + height - radius, radius, Math.PI, Math.PI / 2, true)
    path.lineTo(x + width - radius, y + height)
    path.arc(x + width - radius, y + height - radius, radius, Math.PI / 2, 0, true)
    path.quadraticCurveTo(x + width - radius * 0.4, y + height - deep, x + width / 2, y + height - deep)
    path.quadraticCurveTo(x + radius * 0.4, y + height - deep, x, y + height - radius)
  }))
}

function sheen(g: Native, { path, left, top, right, bottom }: Shape, alpha: number): void {
  const light = g.createLinearGradient(left, top, left + (right - left) * 0.1, top + (bottom - top) * 0.6)
  light.addColorStop(0, css(WHITE, 0.45 * alpha))
  light.addColorStop(1, css(WHITE, 0))
  g.fillStyle = light
  g.fill(path)
}

export const jelly: Brush = {
  fill(bench, shape, thin) {
    const { g, grid: { unit } } = bench
    const ink = { ...thin, alpha: thin.alpha ** DENSER }
    const color = colorOf(bench, ink)
    g.fillStyle = css(color, ink.alpha)
    if (tiny(shape, GRAIN * unit) && shape.parts.every(({ kind }) => kind === 'rect')) { g.fill(shape.path); return }
    if (shape.loose) {
      g.fill(shape.path)
      if (least(shape) >= BIG * unit) sheen(g, shape, ink.alpha)
      return
    }
    g.fill(partsPath(shape.parts, (path, { kind, x, y, width, height }) => {
      if (kind === 'disc') { path.moveTo(x + width, y + height / 2); path.arc(x + width / 2, y + height / 2, width / 2, 0, Math.PI * 2) } else path.roundRect(x, y, width, height, Math.min(width / 2, height / 2, ROUNDEST * unit))
    }))
    if (ink.alpha >= 0.25) belly(g, shape.parts, unit, ink.alpha)
    if (ink.alpha >= 0.25) gloss(g, shape.parts, unit, ink.alpha)
  },
  stroke(bench, shape, ink, width) {
    const { g, grid: { unit } } = bench
    const thick = ink.alpha < 0.3 ? width : Math.max(width * PUFF, width + 0.5 * unit)
    g.save()
    g.lineCap = 'round'
    g.lineJoin = 'round'
    outline(g, shape, css(colorOf(bench, ink), ink.alpha), thick)
    if (thick >= TUBE * unit) {
      g.translate(-thick * 0.06, -thick * 0.2)
      outline(g, shape, css(WHITE, 0.6 * ink.alpha), thick * 0.24)
    }
    g.restore()
  },
  wash(bench, shape, fade) {
    if (fade.along.length === 4) { bench.g.fillStyle = fade.native(bench.g); bench.g.fill(shape.path); return }
    stepped(bench, shape, fade, { bands: BALL_BANDS, harden: (alpha) => ramp(alpha, 0.2, 0.45) })
  },
  letter: (_, { rgb, alpha }) => css(rgb, alpha),
  develop(bench, image) {
    const { inks: { ground, accent, ink } } = bench
    shadePicture(bench, image, ({ out }) => (tone) => {
      const deep = ramp(tone, 0.015, 0.5) * LAYERS
      const layer = Math.floor(deep)
      const level = (layer + ramp(deep - layer, 0.78, 1)) / LAYERS
      if (level <= 0.75) mixInto(out, ground, accent, level / 0.75)
      else mixInto(out, accent, blend(ink, accent, 0.25), (level - 0.75) * 4)
    })
  }
}
