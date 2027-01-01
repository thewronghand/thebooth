import type { LayerBox, SlotName, SmallView, SoundSource, SquareView, VisualizerScene, VisualizerSound, VisualizerStyle, WideView } from '@/lib/api'
import type { OutlinesOff } from '@/features/editor/outlines'
import { SLOTS, drawsDots } from '@/features/editor/visualizer'
import { ArtPainter } from './art/artPainter'
import { PIECES, readsBack, type ArtView } from './art/catalog'
import { Bars } from './bars'
import { isCraft } from './craft/craft'
import { Crafted } from './craft/crafted'
import { Dots } from './dots'
import { Graph } from './graph'
import { Heat } from './heat'
import type { Look } from './look'
import { CRAFTS, RPG, TERMINAL, type Recolor } from './palette'
import { Radar } from './radar'
import { Rhythm } from './rhythm'
import { Ridge } from './ridge'
import { Ring } from './ring'
import { transpose, type Note, type Scene, type ShadeChange } from './scene'
import type { SlotPainter } from './slot'
import { decodeSound } from './sound'
import { Spectrum } from './spectrum'
import { Trail } from './trail'
import type { SlotTints } from './trackerTint'
import { Waveform } from './wave'

type Painter = new (scene: Scene, box: LayerBox, dots?: boolean) => SlotPainter
type LiveSquare = Exclude<SquareView, 'off' | ArtView>
type LiveWide = Exclude<WideView, 'off'>
export interface SlotBoxes { square: LayerBox; wide: LayerBox; second?: LayerBox; third?: LayerBox; fourth?: LayerBox; fifth?: LayerBox; sixth?: LayerBox }
export interface SplitViews { second?: SquareView; third?: SmallView; fourth?: SmallView; fifth?: SmallView; sixth?: SmallView; sources?: Partial<Record<SlotName, SoundSource>> }

const SQUARE_PAINTERS: Readonly<Record<LiveSquare, Painter>> = { radar: Radar, graph: Graph, trail: Trail, ring: Ring, spectrum: Spectrum, ridge: Ridge, wave: Waveform }
const isArt = (view: SquareView): view is ArtView => view in PIECES
const WIDE_PAINTERS: Readonly<Record<LiveWide, Painter>> = { bars: Bars, heat: Heat, rhythm: Rhythm }

export interface Drawing extends SplitViews { dots?: boolean; tints?: SlotTints }

const RECOLORS: Readonly<Record<VisualizerStyle, Recolor | undefined>> = { smooth: undefined, dots: TERMINAL, rpg: RPG, ...CRAFTS }

export function lookOf(data: Pick<VisualizerScene, 'shade' | 'boxes' | 'layout'>, opacity: number, style: VisualizerStyle, outlinesOff: OutlinesOff = []): Look {
  const shade: readonly ShadeChange[] = data.shade.length > 0 ? data.shade : [[0, 'dark']]
  const bare = (['wide', ...SLOTS] as const).flatMap((slot) => {
    const box = data.boxes[slot]
    return box && (data.layout?.ruled || outlinesOff.includes(slot)) ? [box] : []
  })
  return {
    shade, opacity, recolor: RECOLORS[style],
    ...(bare.length > 0 ? { bare } : {})
  }
}

type SceneData = Pick<VisualizerScene, 'levels' | 'level_rate' | 'sound' | 'words'>

export function sceneOf(notes: readonly Note[], { levels, level_rate: levelRate, sound, words = [] }: SceneData): Scene {
  const decoded = (source: SoundSource) => decodeSound(sound, source)
  return { notes, levels, levelRate, sound: decoded('both'), alone: { vocals: decoded('vocals'), mr: decoded('mr') }, words }
}

export function slotPainters(scene: Scene, square: SquareView, wide: WideView, boxes: SlotBoxes, style: VisualizerStyle = 'smooth', { second, third, fourth, fifth, sixth, sources = {}, dots: chosen, tints = {} }: Drawing = {}): SlotPainter[] {
  if (scene.notes.length === 0) return []
  const dots = drawsDots(style, chosen)
  const dotted = (painter: SlotPainter): SlotPainter => dots ? new Dots(painter, style === 'dither') : isCraft(style) ? new Crafted(painter, style) : painter
  const squarePainter = (slot: SlotName, view: SquareView = 'off') => {
    const [box, source = 'both'] = [boxes[slot], sources[slot]]
    const heard = source === 'both' ? scene : { ...scene, sound: scene.alone?.[source], source }
    if (view === 'off' || !box) return []
    if (isArt(view)) return [new ArtPainter(heard, box, PIECES[view], { style, dots, stepped: dots && readsBack(view, style), ...(view === 'tracker' && { tint: tints[slot] }) }, source)]
    return [dotted(new SQUARE_PAINTERS[view](heard, box, dots))]
  }
  return [
    ...squarePainter('square', square),
    ...(wide === 'off' ? [] : [dotted(new WIDE_PAINTERS[wide](scene, boxes.wide, dots))]),
    ...squarePainter('second', second),
    ...squarePainter('third', third),
    ...squarePainter('fourth', fourth),
    ...squarePainter('fifth', fifth),
    ...squarePainter('sixth', sixth)
  ]
}

function transposeTones(sound: VisualizerSound | undefined, semitones: number): VisualizerSound | undefined {
  if (!sound?.mr?.tones) return sound
  return { ...sound, mr: { ...sound.mr, tones: sound.mr.tones.map(([start, end, midi]) => [start, end, midi + semitones]) } }
}

export function livePainters(data: VisualizerScene, square: SquareView, wide: WideView, semitones: number, style: VisualizerStyle = 'smooth', drawing: Drawing = {}): SlotPainter[] {
  const notes = transpose(data.notes.map(([start, end, midi]) => ({ start, end, midi })), semitones)
  return slotPainters(sceneOf(notes, { ...data, sound: transposeTones(data.sound, semitones) }), square, wide, data.boxes, style, drawing)
}
