import type { LayerBox, SlotName, SmallView, SoundSource, SquareView, VisualizerScene, VisualizerStyle, WideView } from '@/lib/api'
import { Bars } from './bars'
import { Dots } from './dots'
import { Graph } from './graph'
import { Heat } from './heat'
import type { Look } from './look'
import { RPG, TERMINAL, type Recolor } from './palette'
import { Radar } from './radar'
import { Rhythm } from './rhythm'
import { Ridge } from './ridge'
import { Ring } from './ring'
import { transpose, type Note, type Scene, type ShadeChange } from './scene'
import type { SlotPainter } from './slot'
import { decodeSound } from './sound'
import { Spectrum } from './spectrum'
import { Trail } from './trail'
import { Waveform } from './wave'

type Painter = new (scene: Scene, box: LayerBox, dots?: boolean) => SlotPainter
type LiveSquare = Exclude<SquareView, 'off'>
type LiveWide = Exclude<WideView, 'off'>
export interface SlotBoxes { square: LayerBox; wide: LayerBox; second?: LayerBox; third?: LayerBox; fourth?: LayerBox }
export interface SplitViews { second?: SquareView; third?: SmallView; fourth?: SmallView; sources?: Partial<Record<SlotName, SoundSource>> }

const SQUARE_PAINTERS: Readonly<Record<LiveSquare, Painter>> = { radar: Radar, graph: Graph, trail: Trail, ring: Ring, spectrum: Spectrum, ridge: Ridge, wave: Waveform }
const WIDE_PAINTERS: Readonly<Record<LiveWide, Painter>> = { bars: Bars, heat: Heat, rhythm: Rhythm }

const DOT_COLORS: Readonly<Record<VisualizerStyle, Recolor | null>> = { smooth: null, dots: TERMINAL, rpg: RPG }

export function lookOf(data: Pick<VisualizerScene, 'shade' | 'boxes' | 'layout'>, opacity: number): Look {
  const shade: readonly ShadeChange[] = data.shade.length > 0 ? data.shade : [[0, 'dark']]
  const { square, wide, second, third, fourth } = data.boxes
  const squares = second ? [square, second] : [square]
  const small = [third, fourth].filter((box) => box !== undefined)
  const bare = data.layout?.ruled ? [...squares, ...small, wide] : data.layout?.bare_squares ? squares : null
  return {
    shade, opacity,
    ...(data.layout?.panels_stay ? { panelsStay: true } : {}),
    ...(bare ? { bare } : {})
  }
}

type SceneData = Pick<VisualizerScene, 'levels' | 'level_rate' | 'sound'>

export function sceneOf(notes: readonly Note[], { levels, level_rate: levelRate, sound }: SceneData): Scene {
  const decoded = (source: SoundSource) => decodeSound(sound, source)
  return { notes, levels, levelRate, sound: decoded('both'), alone: { vocals: decoded('vocals'), mr: decoded('mr') } }
}

export function slotPainters(scene: Scene, square: SquareView, wide: WideView, boxes: SlotBoxes, style: VisualizerStyle = 'smooth', { second, third, fourth, sources = {} }: SplitViews = {}): SlotPainter[] {
  if (scene.notes.length === 0) return []
  const recolor = DOT_COLORS[style]
  const dots = recolor !== null
  const squarePainter = (slot: SlotName, view: SquareView = 'off') => {
    const [box, source = 'both'] = [boxes[slot], sources[slot]]
    const heard = source === 'both' ? scene : { ...scene, sound: scene.alone?.[source] }
    return view === 'off' || !box ? [] : [new SQUARE_PAINTERS[view](heard, box, dots)]
  }
  const painters = [
    ...squarePainter('square', square),
    ...(wide === 'off' ? [] : [new WIDE_PAINTERS[wide](scene, boxes.wide, dots)]),
    ...squarePainter('second', second),
    ...squarePainter('third', third),
    ...squarePainter('fourth', fourth)
  ]
  return recolor ? painters.map((painter) => new Dots(painter, recolor)) : painters
}

export function livePainters(data: VisualizerScene, square: SquareView, wide: WideView, semitones: number, style: VisualizerStyle = 'smooth', split: SplitViews = {}): SlotPainter[] {
  const notes = transpose(data.notes.map(([start, end, midi]) => ({ start, end, midi })), semitones)
  return slotPainters(sceneOf(notes, data), square, wide, data.boxes, style, split)
}
