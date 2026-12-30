import { EDGE, HALO, PANEL, type Paint, type Paints, type Recolor, type Tone } from './palette'
import { roundHalfEven, type Box, type ShadeChange } from './scene'

export type Context = Pick<CanvasRenderingContext2D,
  'save' | 'restore' | 'beginPath' | 'rect' | 'clip' | 'fillRect' | 'strokeRect' | 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'arc' | 'roundRect' |
  'stroke' | 'fill' | 'fillText' | 'strokeText' | 'measureText' | 'translate' | 'getTransform' |
  'fillStyle' | 'strokeStyle' | 'lineWidth' | 'lineCap' | 'lineJoin' | 'font' | 'textBaseline' | 'shadowColor' | 'shadowBlur' | 'shadowOffsetX'>
export type Surface = Context & Pick<CanvasRenderingContext2D, 'clearRect' | 'setTransform' | 'drawImage' | 'globalAlpha' | 'imageSmoothingEnabled'>

export const FONT_FAMILY = 'thebooth-visualizer-mono'
export const MIN_PANEL_OPACITY = 85
export const CHANGE_SECONDS = 0.8
const TEXT_CHANGE_SECONDS = 0.16
const HALO_WIDTH = 3.2

export interface Look { shade: readonly ShadeChange[]; opacity: number; recolor?: Recolor; panelsStay?: boolean; bare?: readonly Box[] }
export type Anchor = 'left' | 'center' | 'right'
export interface Caption { body: string; size: number; paints: Paints; anchor?: Anchor; bold?: boolean }
type Channels = readonly [opacity: number, red: number, green: number, blue: number]

function channels([color, transparency]: Paint): Channels {
  return [(255 - transparency) / 255, parseInt(color.slice(1, 3), 16) / 255, parseInt(color.slice(3, 5), 16) / 255, parseInt(color.slice(5, 7), 16) / 255]
}

function recolored({ recolor }: Look, paints: Paints, tone: Tone): Paint {
  const [base, transparency] = paints[tone]
  return [recolor?.[tone][base] ?? base, transparency]
}

export function toneAt(shade: readonly ShadeChange[], moment: number, seconds: number): [Tone, Tone, number] {
  let current = shade[0][1]
  for (const [at, following] of shade.slice(1)) {
    const begin = at - seconds / 2
    const finish = at + seconds / 2
    if (moment >= finish) current = following
    else if (moment > begin) return [current, following, (moment - begin) / seconds]
    else break
  }
  return [current, current, 0]
}

export function color(look: Look, paints: Paints, moment: number, seconds = CHANGE_SECONDS, multiply = 1): string {
  const [start, end, amount] = toneAt(look.shade, moment, seconds)
  const before = channels(recolored(look, paints, start))
  const after = channels(recolored(look, paints, end))
  const [opacity, red, green, blue] = before.map((value, index) => value + (after[index] - value) * amount)
  const alpha = Math.max(0, Math.min(255, roundHalfEven(opacity * multiply * 255)))
  return `rgba(${roundHalfEven(red * 255)},${roundHalfEven(green * 255)},${roundHalfEven(blue * 255)},${alpha / 255})`
}

export function textColor(look: Look, paints: Paints, moment: number): string {
  return color(look, paints, moment, TEXT_CHANGE_SECONDS)
}

export function panelTransparency(opacity: number): number {
  return roundHalfEven(255 * (1 - Math.max(opacity, MIN_PANEL_OPACITY) / 100))
}

export function panel(context: Context, look: Look, box: Box, moment: number): void {
  const [left, top, right, bottom] = box
  const transparency = panelTransparency(look.opacity)
  context.fillStyle = color(look, { dark: [PANEL.dark, transparency], light: [PANEL.light, transparency] }, moment)
  context.fillRect(left, top, right - left, bottom - top)
  if (!look.bare?.includes(box)) edge(context, look, box, moment)
}

export function edge(context: Context, look: Look, [left, top, right, bottom]: Box, moment: number): void {
  context.strokeStyle = color(look, EDGE, moment)
  context.lineWidth = 1
  context.strokeRect(left + 0.5, top + 0.5, right - left - 1, bottom - top - 1)
}

let baselines = new WeakMap<Context, Map<string, number>>()

function baseline(context: Context, font: string): number {
  const measured = baselines.get(context) ?? new Map<string, number>()
  const known = measured.get(font)
  if (known !== undefined) return known
  const metrics = context.measureText('M')
  const value = (metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2
  baselines.set(context, measured.set(font, value))
  return value
}

export function forgetFontMetrics(): void {
  baselines = new WeakMap()
}

export function text(context: Context, look: Look, at: readonly [number, number], { body, size, paints, anchor = 'left', bold = false }: Caption, moment: number): void {
  const font = `${bold ? 700 : 400} ${size}px "${FONT_FAMILY}", monospace`
  context.font = font
  context.textBaseline = 'alphabetic'
  const width = context.measureText(body).width
  const x = at[0] - (anchor === 'center' ? width / 2 : anchor === 'right' ? width : 0)
  const y = at[1] + baseline(context, font)
  context.lineWidth = HALO_WIDTH
  context.lineJoin = 'round'
  context.strokeStyle = textColor(look, HALO, moment)
  context.strokeText(body, x, y)
  context.fillStyle = textColor(look, paints, moment)
  context.fillText(body, x, y)
}

export function pill(context: Context, left: number, top: number, width: number, height: number): void {
  context.roundRect(left, top, width, height, Math.min(width, height) / 2)
}

export function clipTo(context: Context, left: number, top: number, right: number, bottom: number): void {
  context.beginPath()
  context.rect(left, top, right - left, bottom - top)
  context.clip()
}
