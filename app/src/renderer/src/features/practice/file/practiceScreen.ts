import type { AnyLayout, BackdropPaint, LayerBox, LayoutChoice, LyricWord, MediaSlot, PictureCloseup, SceneLayout, SlotBackdrop, SlotName, SmallView, SoundBands, SoundSource, SourceSound, SquareView, TrackerColors, VisualizerScene, VisualizerSound, VisualizerStyle, VocalNote, WideView } from '@/lib/api'
import { OUTLINE_AREAS, type OutlinesOff } from '@/features/editor/outlines'
import { MEDIA_SLOTS, takesBackdrop } from '@/features/editor/slotMedia'
import { TRACKER_COLORS } from '@/features/editor/trackerColors'
import { UPRIGHT_LAYOUTS, isUpright } from '@/features/editor/uprightLayout'
import { SLOTS, SMALL_VIEWS, SQUARE_VIEWS, WIDE_VIEWS, type CraftStyle, type SlotSources } from '@/features/editor/visualizer'
import { box, broken, fields, flag, json, list, matched, media, number, oneOf, text, whole, type Bytes, type PracticeMedia } from './practiceFields'

const MAX_BANDS = 256
export const LAYOUTS = ['tall', 'sheet', 'collage', 'strip', 'gauge', 'scene'] as const satisfies readonly LayoutChoice[]
const SOURCES = ['vocals', 'mr', 'both'] as const satisfies readonly SoundSource[]
const TONES = ['dark', 'light'] as const

export interface PracticeVisualizer { square: SquareView; wide: WideView; second?: SquareView; third?: SmallView; fourth?: SmallView; fifth?: SmallView; sixth?: SmallView; sources?: SlotSources; trackerColors?: TrackerColors; outlinesOff?: OutlinesOff; opacity: number; scene: VisualizerScene }
export type ThemeSubtitles = Partial<Record<VisualizerStyle, string>>
export interface PracticePortrait { layout: SceneLayout; subtitles: ThemeSubtitles; visualizer: PracticeVisualizer | null; media: Partial<Record<MediaSlot, PracticeMedia>> }

function readCloseup(value: unknown): PictureCloseup {
  const closeup = fields(value)
  const [x, y] = list(closeup.focus)
  return { box: box(closeup.box), zoom: number(closeup.zoom, 1), focus: [number(x, 0, 1), number(y, 0, 1)] }
}

function readSlots<Value>(value: unknown, read: (value: unknown) => Value): Partial<Record<MediaSlot, Value>> {
  return Object.fromEntries(Object.entries(fields(value)).map(([slot, item]) => [oneOf(slot, MEDIA_SLOTS), read(item)]))
}

const LANDSCAPE_SLOTS = ['square', 'second', 'third', 'fourth', 'fifth'] as const satisfies readonly SlotName[]

export function readBackdropFiles(value: unknown, visualizer: PracticeVisualizer | null, file: (name: unknown) => Bytes): PracticePortrait['media'] {
  return Object.fromEntries(Object.entries(fields(value)).map(([name, item]) => {
    const slot = oneOf(name, LANDSCAPE_SLOTS)
    if (!visualizer?.scene.boxes[slot] || !takesBackdrop(visualizer[slot])) throw broken()
    return [slot, media(item, file)]
  }))
}

export function readLayout(value: unknown, names: readonly AnyLayout[]): SceneLayout {
  const layout = fields(value)
  const canvas = fields(layout.canvas)
  const color = (style: VisualizerStyle): string => matched(canvas[style], /^#[0-9a-f]{6}$/i)
  const added = (style: CraftStyle): string => canvas[style] === undefined ? color('smooth') : color(style)
  const name = oneOf(layout.name, names)
  return {
    name,
    ...(layout.picture === undefined && isUpright(name) ? {} : { picture: box(layout.picture) }),
    canvas: { smooth: color('smooth'), dots: color('dots'), rpg: color('rpg'), synth: added('synth'), dither: added('dither'), akira: added('akira'), jelly: added('jelly'), riso: added('riso') },
    panels_stay: flag(layout.panels_stay),
    ...(layout.closeup === undefined ? {} : { closeup: readCloseup(layout.closeup) }),
    ...(layout.media === undefined ? {} : { media: readSlots<LayerBox>(layout.media, box) }),
    ...(layout.ruled === undefined ? {} : { ruled: flag(layout.ruled) }),
    ...(layout.gray_contrast === undefined ? {} : { gray_contrast: number(layout.gray_contrast, 0) })
  }
}

function readSound(value: unknown): VisualizerSound {
  const { beats, ...heard } = fields(value)
  const bytes = (value: unknown): string => {
    const data = matched(value, /^[A-Za-z0-9+/]*={0,2}$/)
    if (data.length % 4 !== 0) throw broken()
    return data
  }
  const packed = (part: unknown) => ({ rate: number(fields(part).rate, 1), data: bytes(fields(part).data) })
  const grid = (part: unknown): SoundBands => ({ ...packed(part), count: whole(fields(part).count, 1, MAX_BANDS) })
  const triple = (item: unknown): [number, number, number] => {
    const [first, second, third] = list(item)
    return [number(first), number(second), number(third)]
  }
  const times = beats === undefined ? [] : list(fields(beats).at).map((at) => number(at))
  if (times.some((at, index) => index > 0 && at <= times[index - 1])) throw broken()
  const measured = (part: unknown): SourceSound => {
    const { bands, wave, levels, pan, stereo, hits, tones } = fields(part)
    return {
      ...(bands === undefined ? {} : { bands: grid(bands) }),
      ...(wave === undefined ? {} : { wave: packed(wave) }),
      ...(levels === undefined ? {} : { levels: grid(levels) }),
      ...(pan === undefined ? {} : { pan: grid(pan) }),
      ...(stereo === undefined ? {} : { stereo: { rate: number(fields(stereo).rate, 1), left: bytes(fields(stereo).left), right: bytes(fields(stereo).right) } }),
      ...(hits === undefined ? {} : { hits: list(hits).map(triple) }),
      ...(tones === undefined ? {} : { tones: list(tones).map(triple) })
    }
  }
  return {
    ...Object.fromEntries(SOURCES.flatMap((source) => heard[source] === undefined ? [] : [[source, measured(heard[source])]])),
    ...(beats === undefined ? {} : { beats: { at: times, first_bar: whole(fields(beats).first_bar, 0, 3) } })
  }
}

function readWord(value: unknown): LyricWord {
  const [start, end, word, line] = list(value)
  return [number(start), number(end), text(word), whole(line, 0)]
}

function readSources(value: unknown): SlotSources {
  const sources = fields(value)
  return Object.fromEntries(SLOTS.flatMap((slot) => (slot === 'fifth' || slot === 'sixth') && sources[slot] === undefined ? [] : [[slot, oneOf(sources[slot], SOURCES)]]))
}

function readBackdrop(value: unknown): SlotBackdrop {
  const backdrop = fields(value)
  const paint = (value: unknown): BackdropPaint => {
    const { veil, ink, strike } = fields(value)
    const veils = list(veil).map((part) => number(part, 0, 1))
    const colors = (part: unknown): string[] => {
      const found = list(part).map((color) => matched(color, /^#[0-9a-f]{6}$/))
      if (found.length !== veils.length) throw broken()
      return found
    }
    if (veils.length === 0) throw broken()
    return { veil: veils, ...(ink === undefined ? {} : { ink: colors(ink) }), ...(strike === undefined ? {} : { strike: colors(strike) }) }
  }
  return { rate: number(backdrop.rate, 0.1), dark: paint(backdrop.dark), light: paint(backdrop.light) }
}

function readTrackers<Value>(value: unknown, read: (value: unknown) => Value): Partial<Record<SlotName, Value>> {
  return Object.fromEntries(Object.entries(fields(value)).map(([slot, item]) => [oneOf(slot, SLOTS), read(item)]))
}

export function readVisualizer(value: unknown, notes: VocalNote[], layout: SceneLayout | undefined, file: (name: unknown) => Bytes): PracticeVisualizer | null {
  if (value === null) return null
  const chosen = fields(value)
  const drawn = fields(json(file(chosen.file)))
  const boxes = fields(drawn.boxes)
  const second = layout !== undefined && (chosen.second !== undefined || boxes.second !== undefined)
  const small = layout !== undefined && boxes.third !== undefined
  const fifth = small && boxes.fifth !== undefined
  const sixth = fifth && boxes.sixth !== undefined
  return {
    square: oneOf(chosen.square, SQUARE_VIEWS),
    wide: oneOf(chosen.wide, WIDE_VIEWS),
    ...(second ? { second: oneOf(chosen.second, SQUARE_VIEWS) } : {}),
    ...(small ? { third: oneOf(chosen.third, SMALL_VIEWS), fourth: oneOf(chosen.fourth, SMALL_VIEWS) } : {}),
    ...(fifth ? { fifth: oneOf(chosen.fifth, SMALL_VIEWS) } : {}),
    ...(sixth ? { sixth: oneOf(chosen.sixth, SMALL_VIEWS) } : {}),
    ...(chosen.sources === undefined ? {} : { sources: readSources(chosen.sources) }),
    ...(chosen.outlines_off === undefined ? {} : { outlinesOff: list(chosen.outlines_off).map((area) => oneOf(area, OUTLINE_AREAS)) }),
    ...(chosen.tracker_colors === undefined ? {} : { trackerColors: readTrackers(chosen.tracker_colors, (color) => oneOf(color, TRACKER_COLORS)) }),
    opacity: number(chosen.opacity, 0, 100),
    scene: {
      notes,
      levels: list(drawn.levels).map((level) => number(level)),
      level_rate: number(drawn.level_rate, 1),
      shade: list(drawn.shade).map((change) => {
        const [at, tone] = list(change)
        return [number(at, 0), oneOf(tone, TONES)]
      }),
      boxes: { square: box(boxes.square), wide: box(boxes.wide), ...(second ? { second: box(boxes.second) } : {}), ...(small ? { third: box(boxes.third), fourth: box(boxes.fourth) } : {}), ...(fifth ? { fifth: box(boxes.fifth) } : {}), ...(sixth ? { sixth: box(boxes.sixth) } : {}) },
      ...(drawn.sound === undefined ? {} : { sound: readSound(drawn.sound) }),
      ...(drawn.words === undefined ? {} : { words: list(drawn.words).map(readWord) }),
      ...(drawn.backdrops === undefined ? {} : { backdrops: readTrackers(drawn.backdrops, readBackdrop) }),
      ...(layout ? { layout } : {})
    }
  }
}

export function readThemeSubtitles(value: unknown, file: (name: unknown) => Bytes): ThemeSubtitles {
  if (value === undefined) return {}
  return Object.fromEntries(Object.entries(fields(value)).map(([style, name]) => [style, new TextDecoder().decode(file(name))]))
}

export function readPortrait(value: unknown, notes: VocalNote[], file: (name: unknown) => Bytes): PracticePortrait {
  const portrait = fields(value)
  const layout = readLayout(portrait.layout, UPRIGHT_LAYOUTS)
  const files = portrait.media === undefined ? {} : readSlots(portrait.media, (value) => media(value, file))
  if (MEDIA_SLOTS.some((slot) => files[slot] && !layout.media?.[slot])) throw broken()
  return { layout, subtitles: readThemeSubtitles(portrait.subtitles, file), visualizer: readVisualizer(portrait.visualizer, notes, layout, file), media: files }
}
