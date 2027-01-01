import { type Bench, type Fade, type FadeLine, type FadeRing, type Native, type Part, type Shape, type Stop } from './craftCanvas'
import { blend, css, parse, type Ink } from './ink'

const FAR = 1e4
const BANDS = 12
const BARE = 0.04

export const strength = ({ depth, alpha }: Ink): number => depth * alpha
export const least = ({ left, top, right, bottom }: Shape): number => Math.min(right - left, bottom - top)
export const tall = ({ top, bottom }: Shape): number => bottom - top
export const finest = (shape: Shape): number => shape.loose ? least(shape) : shape.parts.reduce((low, { width, height }) => Math.min(low, width, height), Infinity)

export const tiny = ({ parts, loose }: Shape, limit: number): boolean => !loose && parts.every(({ width, height }) => Math.max(width, height) < limit)
export const slender = ({ parts, loose }: Shape, limit: number): boolean => !loose && parts.every(({ width, height }) => Math.min(width, height) < limit)

export function outline(g: Native, { path }: Shape, color: string, width: number): void {
  g.strokeStyle = color
  g.lineWidth = width
  g.stroke(path)
}

export function partsPath(parts: readonly Part[], put: (path: Path2D, part: Part) => void): Path2D {
  const path = new Path2D()
  for (const part of parts) put(path, part)
  return path
}

function ring([, , , x, y, far]: FadeRing, from: number, to: number): Path2D {
  const path = new Path2D()
  const outer = to >= 1 ? FAR : far * to
  path.moveTo(x + outer, y)
  path.arc(x, y, outer, 0, Math.PI * 2)
  if (from > 0) { path.moveTo(x + far * from, y); path.arc(x, y, far * from, 0, Math.PI * 2, true) }
  return path
}

function strip([x0, y0, x1, y1]: FadeLine, from: number, to: number): Path2D {
  const path = new Path2D()
  const [dx, dy] = [x1 - x0, y1 - y0]
  const long = Math.hypot(dx, dy) || 1
  const [across, down] = [-dy / long * FAR, dx / long * FAR]
  const [begin, end] = [from <= 0 ? -FAR / long : from, to >= 1 ? FAR / long : to]
  const at = (place: number, side: number) => [x0 + dx * place + across * side, y0 + dy * place + down * side] as const
  path.moveTo(...at(begin, -1)); path.lineTo(...at(end, -1)); path.lineTo(...at(end, 1)); path.lineTo(...at(begin, 1))
  path.closePath()
  return path
}

function toneAt(stops: readonly { at: number; tone: number }[], place: number): number {
  const next = stops.findIndex(({ at }) => at >= place)
  if (next <= 0) return stops[Math.max(0, next)]?.tone ?? 0
  const [before, after] = [stops[next - 1], stops[next]]
  return before.tone + (after.tone - before.tone) * (place - before.at) / (after.at - before.at || 1)
}

function colorAt(stops: readonly Stop[], place: number, harden: (alpha: number) => number): string {
  const next = Math.max(0, stops.findIndex(({ at }) => at >= place))
  const [[to, over], [from, under]] = [parse(stops[next].color), parse(stops[Math.max(0, next - 1)].color)]
  const span = stops[next].at - (stops[next - 1]?.at ?? 0) || 1
  const amount = next === 0 ? 1 : (place - stops[next - 1].at) / span
  return css(blend(from, to, amount), harden(under + (over - under) * amount))
}

export function stepped({ g }: Bench, { path }: Shape, { along, stops }: Fade, { bands, harden = (alpha) => alpha }: { bands: number; harden?: (alpha: number) => number }): void {
  g.save()
  g.clip(path)
  for (let band = 0; band < bands; band++) {
    g.fillStyle = colorAt(stops, (band + 0.5) / bands, harden)
    const [from, to] = [band / bands, (band + 1) / bands]
    g.fill(along.length === 4 ? strip(along, from, to) : ring(along, from, to))
  }
  g.restore()
}

export function banded({ g, inks }: Bench, { path }: Shape, fade: Fade, style: (tone: number) => CanvasPattern | string): void {
  const stops = fade.stops.map(({ at, color }) => ({ at, tone: strength(inks.read(color)) }))
  const { along } = fade
  g.save()
  g.clip(path)
  for (let band = 0; band < BANDS; band++) {
    const tone = toneAt(stops, (band + 0.5) / BANDS)
    if (tone < BARE) continue
    g.fillStyle = style(tone)
    const [from, to] = [band / BANDS, (band + 1) / BANDS]
    g.fill(along.length === 4 ? strip(along, from, to) : ring(along, from, to))
  }
  g.restore()
}
