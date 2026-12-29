import type { SoundSource, VisualizerStyle } from '@/lib/api'
import { CELL } from '../dotCanvas'
import { panelTransparency, type Look, type Surface } from '../look'
import { visibleSpans, type Box, type Scene, type Span } from '../scene'
import { STEADY_LEAD, STEADY_TRAIL, type SlotPainter } from '../slot'
import type { Piece } from './catalog'
import { Stage, type Canvas, type Colors, type Drawing } from './stage'
import { Track, type Tone } from './track'

const SURFACE_FAILED = '그림판을 만들지 못했습니다.'
const LEVEL_COUNT = 48
const GLOW_SCALE = 1.5

export const THEME_COLORS: Readonly<Record<VisualizerStyle, Colors | null>> = {
  smooth: null,
  dots: { ground: '#0c0a07', ink: '#fff0cf', hues: ['#7a3a00', '#d98200', '#ffb000', '#ffe3b0'] },
  rpg: { ground: '#0d1338', ink: '#ffffff', hues: ['#3a49d8', '#8fa8ff', '#ffd93b', '#fff6cc'] }
}

export function trackOf({ notes, sound = {}, words = [] }: Scene, source: SoundSource): Track {
  const melody = source === 'mr' ? [] : notes.map(({ start, end, midi }): Tone => [start, end, midi])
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

export class ArtPainter implements SlotPainter {
  readonly spans: readonly Span[]
  readonly steady = true
  private readonly colors: Colors
  private readonly draw: Drawing
  private sheet: Sheet | null = null

  constructor(scene: Scene, readonly box: Box, { colors, make }: Piece, private readonly style: VisualizerStyle, source: SoundSource) {
    this.spans = visibleSpans(scene.notes, STEADY_LEAD, STEADY_TRAIL)
    this.colors = THEME_COLORS[style] ?? colors
    this.draw = make(trackOf(scene, source))
  }

  paint(target: Surface, look: Look, moment: number): void { this.cover(target, look, moment, 1) }

  cover(target: Surface, { opacity }: Look, moment: number, scale: number): void {
    const [left, top, right, bottom] = this.box
    const { image, context, stage } = this.open(this.style === 'smooth' ? scale : 1 / CELL)
    context.save()
    stage.block(0, 0, image.width, image.height)
    this.draw(stage, moment)
    context.restore()
    target.save()
    target.globalAlpha *= 1 - panelTransparency(opacity) / 255
    target.imageSmoothingEnabled = this.style === 'smooth'
    target.drawImage(image, left, top, right - left, bottom - top)
    target.restore()
  }

  private open(scale: number): Sheet {
    const [left, top, right, bottom] = this.box
    const [width, height] = [Math.max(1, Math.round((right - left) * scale)), Math.max(1, Math.round((bottom - top) * scale))]
    if (this.sheet?.image.width === width && this.sheet.image.height === height) return this.sheet
    const image = new OffscreenCanvas(width, height)
    const context = image.getContext('2d')
    if (!context) throw new Error(SURFACE_FAILED)
    this.sheet = { image, context, stage: new Stage(context, width, height, this.colors, scale, this.style === 'smooth' ? GLOW_SCALE / scale : 1) }
    return this.sheet
  }
}
