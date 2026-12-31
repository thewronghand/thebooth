import type { SoundSource, VisualizerStyle } from '@/lib/api'
import { CELL } from '../dotCanvas'
import { Dots } from '../dots'
import { CHANGE_SECONDS, edge, panelTransparency, toneAt, type Look, type Surface } from '../look'
import type { Tone } from '../palette'
import { visibleSpans, type Box, type Scene, type Span } from '../scene'
import { STEADY_LEAD, STEADY_TRAIL, type SlotPainter } from '../slot'
import type { Piece } from './catalog'
import { Stage, type Canvas, type Colors, type Drawing } from './stage'
import { Track, type Tone as Sounding } from './track'

const SURFACE_FAILED = '그림판을 만들지 못했습니다.'
export interface Tint { veil?: number; ink?: string; strike?: string }
export interface ArtLook { style: VisualizerStyle; dots: boolean; tint?: (tone: Tone) => Tint }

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
  }
}

export function tinted(theme: Colors, { ink, strike = theme.ink }: Tint): Colors {
  return ink ? { ...theme, ink, hues: theme.hues.map(() => strike) } : theme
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

interface Sheet { image: OffscreenCanvas; context: Canvas; stage: Stage }
interface Laid { scale: number; alpha: number; tint: Tint }

export class ArtPainter implements SlotPainter {
  readonly spans: readonly Span[]
  readonly steady = true
  private readonly draw: Drawing
  private readonly dottedEdge: Dots | null
  private readonly sheets: Partial<Record<Tone, Sheet>> = {}

  constructor(scene: Scene, readonly box: Box, make: Piece, private readonly art: ArtLook, source: SoundSource) {
    this.spans = visibleSpans(scene.notes, STEADY_LEAD, STEADY_TRAIL)
    this.draw = make(trackOf(scene, source))
    this.dottedEdge = art.dots ? new Dots({ box, spans: this.spans, paint: (context, look, moment) => edge(context, look, box, moment) }) : null
  }

  paint(target: Surface, look: Look, moment: number): void { this.cover(target, look, moment, 1) }

  cover(target: Surface, look: Look, moment: number, scale: number): void {
    const [current, following, amount] = toneAt(look.shade, moment, CHANGE_SECONDS)
    const [tint, next] = [this.tint(current), this.tint(following)]
    const solid = tint.veil === undefined ? 1 - panelTransparency(look.opacity) / 255 : 1
    const over = solid * amount
    this.lay(target, current, moment, { scale, tint, alpha: over < 1 ? (solid - over) / (1 - over) : 0 })
    if (amount > 0) this.lay(target, following, moment, { scale, tint: next, alpha: over })
    if (look.bare?.includes(this.box)) return
    if (this.dottedEdge) this.dottedEdge.cover(target, look, moment, scale, 'drawing')
    else edge(target, look, this.box, moment)
  }

  private tint(tone: Tone): Tint { return this.art.tint?.(tone) ?? {} }

  private lay(target: Surface, tone: Tone, moment: number, { scale, alpha, tint }: Laid): void {
    const [left, top, right, bottom] = this.box
    const { image, context, stage } = this.open(tone, this.art.dots ? 1 / CELL : scale, tint)
    context.save()
    if (tint.veil !== undefined) { context.clearRect(0, 0, image.width, image.height); context.globalAlpha = tint.veil }
    stage.block(0, 0, image.width, image.height)
    if (tint.veil !== undefined) context.globalAlpha = 1
    this.draw(stage, moment)
    context.restore()
    target.save()
    target.globalAlpha *= alpha
    target.imageSmoothingEnabled = !this.art.dots
    target.drawImage(image, left, top, right - left, bottom - top)
    target.restore()
  }

  private open(tone: Tone, scale: number, tint: Tint): Sheet {
    const [left, top, right, bottom] = this.box
    const [width, height] = [Math.max(1, Math.round((right - left) * scale)), Math.max(1, Math.round((bottom - top) * scale))]
    const known = this.sheets[tone]
    const { style, dots } = this.art
    const colors = tinted(THEME_COLORS[style][tone], tint)
    const fits = known?.image.width === width && known.image.height === height
    if (fits && known.stage.colors.ink === colors.ink && known.stage.colors.hues[0] === colors.hues[0]) return known
    const image = fits ? known.image : new OffscreenCanvas(width, height)
    const context = fits ? known.context : image.getContext('2d')
    if (!context) throw new Error(SURFACE_FAILED)
    const grain = { scale, glow: dots ? 1 : GLOW_SCALE / scale, dots }
    const sheet = { image, context, stage: new Stage(context, width, height, colors, grain) }
    this.sheets[tone] = sheet
    return sheet
  }
}
