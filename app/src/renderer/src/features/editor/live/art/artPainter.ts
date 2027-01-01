import type { SoundSource, VisualizerStyle } from '@/lib/api'
import { artInks, craftCanvas, isCraft } from '../craft/craft'
import type { Native } from '../craft/craftCanvas'
import { DitherCanvas } from '../craft/ditherCanvas'
import { CELL } from '../dotCanvas'
import { Dots } from '../dots'
import { CHANGE_SECONDS, edge, panelTransparency, toneAt, type Look, type Surface } from '../look'
import type { Tone } from '../palette'
import { visibleSpans, type Box, type Scene, type Span } from '../scene'
import { STEADY_LEAD, STEADY_RISE, STEADY_TRAIL, type Shot, type SlotPainter } from '../slot'
import type { Piece } from './catalog'
import { Stage, isPaper, type Colors, type Drawing, type Grain } from './stage'
import { Track, type Tone as Sounding } from './track'

const SURFACE_FAILED = '그림판을 만들지 못했습니다.'
export interface Tint { veil?: number; ink?: string; strike?: string }
export interface ArtLook { style: VisualizerStyle; dots: boolean; stepped?: boolean; tint?: (tone: Tone) => Tint }

const LEVEL_COUNT = 48
const GLOW_SCALE = 1.5

export const THEME_COLORS: Readonly<Record<VisualizerStyle, Readonly<Record<Tone, Colors>>>> = {
  smooth: {
    dark: { ground: '#0b0f18', ink: '#f2f6ff', hues: ['#2a3f86', '#4c6fd8', '#6f97ff', '#dce7ff'] },
    light: { ground: '#e9ecf2', ink: '#20242e', hues: ['#a9b6e6', '#7086dc', '#2f49d1', '#1b2f9a'] }
  },
  dots: {
    dark: { ground: '#0c0a07', ink: '#fff0cf', hues: ['#7a3a00', '#d98200', '#ffb000', '#ffe3b0'] },
    light: { ground: '#f7f6f3', ink: '#1c1b19', hues: ['#dcc08a', '#b37400', '#8f5200', '#5c3400'] }
  },
  rpg: {
    dark: { ground: '#0d1338', ink: '#ffffff', hues: ['#3a49d8', '#8fa8ff', '#ffd93b', '#fff6cc'] },
    light: { ground: '#e6ecfb', ink: '#161d4a', hues: ['#a9b5e6', '#5f6cb0', '#2f49c7', '#a86500'] }
  },
  synth: {
    dark: { ground: '#120f2e', ink: '#f3eeff', overPicture: { ground: '#0d0d2e', ink: '#f3eeff' }, hues: ['#3d3486', '#8a5bbd', '#ff7a59', '#ffd66e'] },
    light: { ground: '#f8e9ef', ink: '#2b1552', overPicture: { ground: '#f8ecf2', ink: '#2b1552' }, hues: ['#d9b9da', '#a676bd', '#b01c56', '#6e1c6e'] }
  },
  dither: {
    dark: { ground: '#19171b', ink: '#f5f3f8', overPicture: { ground: '#0d0c10', ink: '#f5f3f8' }, hues: ['#4b4160', '#7f6ab0', '#b39de6', '#f5f3f8'] },
    light: { ground: '#f1edf8', ink: '#29272b', hues: ['#cfc4e4', '#a595c4', '#5a4480', '#3a2b57'] }
  },
  akira: {
    dark: { ground: '#1b181a', ink: '#e884aa', overPicture: { ground: '#0d0a0c', ink: '#fcd3e1' }, hues: ['#5a3343', '#a5526f', '#e0709b', '#f0b4ca'] },
    light: { ground: '#f6f0f1', ink: '#9c1a51', overPicture: { ground: '#f6f0f2', ink: '#4d0c27' }, hues: ['#e6bccb', '#cf7497', '#b01e5c', '#7c1440'] }
  },
  jelly: {
    dark: { ground: '#181516', ink: '#f6f3f4', overPicture: { ground: '#0d0b0c', ink: '#f6f3f4' }, hues: ['#6b4a54', '#b9808f', '#f3b9c5', '#fbe3e8'] },
    light: { ground: '#faf7f6', ink: '#292829', hues: ['#f1cfd6', '#d98fa1', '#b0506a', '#8f3a50'] }
  },
  riso: {
    dark: { ground: '#1c1b30', ink: '#a9cbea', overPicture: { ground: '#0d1026', ink: '#cfe3f6' }, hues: ['#3f5686', '#82b1e6', '#f29ac0', '#fbd0e0'] },
    light: { ground: '#e9ebef', ink: '#2c5290', overPicture: { ground: '#e9ecf2', ink: '#182c52' }, hues: ['#b4cae6', '#4d80c8', '#c93f83', '#8e2459'] }
  }
}

export function tinted(theme: Colors, { ink, veil, strike = theme.ink }: Tint): Colors {
  const laid = veil === undefined ? theme : { ...theme, ...theme.overPicture }
  return ink ? { ...laid, ink, hues: theme.hues.map(() => strike) } : laid
}

export function trackOf({ notes, sound = {}, words = [] }: Scene, source: SoundSource): Track {
  const melody = source === 'mr' ? [] : notes.map(({ start, end, midi }): Sounding => [start, end, midi])
  const tones = [...melody, ...(source === 'vocals' ? [] : sound.tones ?? [])].sort((a, b) => a[0] - b[0])
  const { levels, pan, stereo, beats, hits = [] } = sound
  const count = levels?.count ?? LEVEL_COUNT
  const measured = levels ? levels.values.length / count / levels.rate : 0
  return new Track({
    long: Math.max(1, measured, tones.reduce((last, [, end]) => Math.max(last, end), 0)),
    rate: levels?.rate ?? 1, count, bands: levels?.values ?? new Uint8Array(), pan: pan?.values ?? new Uint8Array(),
    waveRate: stereo?.rate ?? 1, left: stereo?.left ?? new Uint8Array(), right: stereo?.right ?? new Uint8Array(),
    hits, notes: tones, beats: beats?.at ?? [], firstBar: beats?.firstBar ?? 0, words
  })
}

interface Sheet { image: OffscreenCanvas; context: Native; stage: Stage; dither?: DitherCanvas }
interface Room { width: number; height: number; grain: Grain; tinted: boolean; known?: DitherCanvas }
type Sheets = Partial<Record<Tone, Sheet>>
interface Laid { scale: number; alpha: number; tint: Tint }
interface Mixture { image: OffscreenCanvas; context: Native }

function mixtureOf(width: number, height: number): Mixture {
  const image = new OffscreenCanvas(width, height)
  const context = image.getContext('2d')
  if (!context) throw new Error(SURFACE_FAILED)
  return { image, context }
}

function copy(context: Native, { image }: Sheet, share: number, way: GlobalCompositeOperation = 'source-over'): void {
  context.save()
  context.globalCompositeOperation = way
  context.globalAlpha = share
  context.drawImage(image, 0, 0)
  context.restore()
}

function flood({ image, context, stage: { colors } }: Sheet, alpha: number): void {
  context.globalAlpha = alpha
  context.fillStyle = colors.ground
  context.fillRect(0, 0, image.width, image.height)
}

export class ArtPainter implements SlotPainter {
  readonly spans: readonly Span[]
  readonly trail = STEADY_TRAIL
  readonly rise = STEADY_RISE
  readonly steady: boolean
  private readonly draw: Drawing
  private readonly dottedEdge: Dots | null
  private readonly sheets: Sheets = {}
  private readonly fronts: Sheets = {}
  private mixture: Mixture | null = null

  constructor(scene: Scene, readonly box: Box, make: Piece, private readonly art: ArtLook, source: SoundSource) {
    this.spans = visibleSpans(scene.notes, STEADY_LEAD, STEADY_TRAIL)
    this.steady = source !== 'vocals'
    this.draw = make(trackOf(scene, source))
    this.dottedEdge = art.dots ? new Dots({ box, spans: this.spans, trail: STEADY_TRAIL, paint: (context, look, moment) => edge(context, look, box, moment) }) : null
  }

  paint(target: Surface, look: Look, moment: number): void { this.cover(target, look, moment, 1) }

  cover(target: Surface, look: Look, moment: number, scale: number): void { this.blend(target, look, moment, scale, [{ moment, strength: 1, share: 1 }]) }

  blend(target: Surface, look: Look, moment: number, scale: number, shots: readonly Shot[]): void {
    const [current, following, amount] = toneAt(look.shade, moment, CHANGE_SECONDS)
    const [tint, next] = [this.tint(current), this.tint(following)]
    const solid = tint.veil === undefined ? 1 - panelTransparency(look.opacity) / 255 : 1
    const over = solid * amount
    if (tint.veil !== undefined && amount > 0) this.paste(target, this.mixed(this.sketched(current, shots, scale, tint), this.sketched(following, shots, scale, next), amount), 1)
    else {
      this.lay(target, current, shots, { scale, tint, alpha: over < 1 ? (solid - over) / (1 - over) : 0 })
      if (amount > 0) this.lay(target, following, shots, { scale, tint: next, alpha: over })
    }
    if (look.bare?.includes(this.box)) return
    if (this.dottedEdge) this.dottedEdge.cover(target, look, moment, scale, 'drawing')
    else edge(target, look, this.box, moment)
  }

  private tint(tone: Tone): Tint { return this.art.tint?.(tone) ?? {} }

  private mixed(from: Sheet, to: Sheet, amount: number): Mixture {
    const { width, height } = from.image
    const known = this.mixture
    const mixture = known?.image.width === width && known.image.height === height ? known : mixtureOf(width, height)
    this.mixture = mixture
    const { context } = mixture
    context.clearRect(0, 0, width, height)
    copy(context, from, 1 - amount, 'lighter')
    copy(context, to, amount, 'lighter')
    return mixture
  }

  private sketched(tone: Tone, shots: readonly Shot[], scale: number, tint: Tint): Sheet {
    const sheet = this.open(tone, scale, tint)
    const front = () => this.open(tone, scale, tint, this.fronts)
    if (tint.veil === undefined) this.cross(sheet, shots, front)
    else this.gather(sheet, shots, tint.veil, front)
    return sheet
  }

  private lay(target: Surface, tone: Tone, shots: readonly Shot[], { scale, alpha, tint }: Laid): void {
    this.paste(target, this.sketched(tone, shots, scale, tint), alpha)
  }

  private paste(target: Surface, { image }: Pick<Mixture, 'image'>, alpha: number): void {
    const [left, top, right, bottom] = this.box
    target.save()
    target.globalAlpha *= alpha
    target.imageSmoothingEnabled = !this.art.dots
    target.drawImage(image, left, top, right - left, bottom - top)
    target.restore()
  }

  private cross(sheet: Sheet, [first, ...rest]: readonly Shot[], front: () => Sheet): void {
    this.shoot(sheet, first)
    for (const shot of rest) copy(sheet.context, this.shoot(front(), shot), shot.share)
  }

  private gather({ image, context, stage }: Sheet, shots: readonly Shot[], veil: number, front: () => Sheet): void {
    context.clearRect(0, 0, image.width, image.height)
    if (shots.length === 1 && shots[0].strength >= 1) this.sketch(stage, shots[0].moment)
    else shots.forEach(({ moment, strength, share }, index) => {
      const next = front()
      next.context.clearRect(0, 0, image.width, image.height)
      this.sketch(next.stage, moment)
      copy(context, next, strength * share * (1 - (shots[index + 1]?.share ?? 0)), 'lighter')
    })
    context.save()
    context.globalCompositeOperation = 'destination-over'
    flood({ image, context, stage }, veil)
    context.restore()
  }

  private sketch(stage: Stage, moment: number): void {
    stage.g.save()
    this.draw(stage, moment)
    stage.g.restore()
    stage.finish()
  }

  private shoot(sheet: Sheet, { moment, strength }: Shot): Sheet {
    const { context, stage } = sheet
    stage.block(0, 0, stage.width, stage.height)
    this.sketch(stage, moment)
    if (strength < 1) {
      context.save()
      flood(sheet, 1 - strength)
      context.restore()
    }
    return sheet
  }

  private open(tone: Tone, scale: number, tint: Tint, sheets = this.sheets): Sheet {
    const [left, top, right, bottom] = this.box
    const spot = (size: number) => [Math.max(1, Math.round((right - left) * size)), Math.max(1, Math.round((bottom - top) * size))] as const
    const { style, dots, stepped = false } = this.art
    const grid = dots ? 1 / CELL : scale
    const screened = dots && style === 'dither'
    const [width, height] = spot(screened ? scale : grid)
    const known = sheets[tone]
    const colors = tinted(THEME_COLORS[style][tone], tint)
    const fits = known?.image.width === width && known.image.height === height
    if (fits && known.stage.colors.ground === colors.ground && known.stage.colors.ink === colors.ink && known.stage.colors.hues[0] === colors.hues[0]) return known
    const image = fits ? known.image : new OffscreenCanvas(width, height)
    const context = fits ? known.context : image.getContext('2d', { willReadFrequently: stepped && !screened })
    if (!context) throw new Error(SURFACE_FAILED)
    const [across, down] = spot(grid)
    const grain = { scale: grid, glow: dots ? 1 : GLOW_SCALE / scale, dots }
    const sheet = { image, context, ...this.stage(context, colors, { width: across, height: down, grain, tinted: tint.ink !== undefined, known: fits ? known.dither : undefined }) }
    sheets[tone] = sheet
    return sheet
  }

  private stage(context: Native, colors: Colors, { width, height, grain, tinted, known }: Room): Pick<Sheet, 'stage' | 'dither'> {
    const { style, dots } = this.art
    if (!isCraft(style) || (dots && style !== 'dither')) return { stage: new Stage(context, width, height, colors, grain) }
    if (dots) {
      const inks = { colors, paper: isPaper(colors) }
      const dither = known ?? new DitherCanvas(context, width, height, inks)
      if (known) known.recolor(inks)
      return { dither, stage: new Stage(dither, width, height, colors, { ...grain, finish: () => { dither.finish() } }) }
    }
    const canvas = craftCanvas(context, style, artInks(colors), { width, height, unit: grain.scale, device: grain.scale, tinted })
    return { stage: new Stage(canvas, width, height, colors, { ...grain, develop: (image) => { canvas.develop(image) } }) }
  }
}
