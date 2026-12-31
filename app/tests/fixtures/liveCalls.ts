import { createHash } from 'node:crypto'
import type { LayerBox } from '@/lib/api'
import { slotPainters } from '@/features/editor/live/live'
import type { Look, Surface } from '@/features/editor/live/look'
import { TERMINAL } from '@/features/editor/live/palette'
import type { Box, Note, Scene } from '@/features/editor/live/scene'
import { paintFrame, type SlotPainter } from '@/features/editor/live/slot'

export type Call = readonly [string, ...unknown[]]
export type View = 'radar' | 'graph' | 'trail' | 'ring' | 'spectrum' | 'ridge' | 'wave' | 'bars' | 'heat' | 'rhythm'
export type LiveStyle = 'smooth' | 'dots'

const METHODS = ['save', 'restore', 'beginPath', 'rect', 'clip', 'fillRect', 'strokeRect', 'clearRect', 'moveTo', 'lineTo', 'quadraticCurveTo', 'arc', 'roundRect', 'stroke', 'fill', 'fillText', 'strokeText', 'setTransform', 'translate', 'drawImage']
const MELODY = [69, 71, 73, 73, 73, 76, 74, 73, 71, 69, 66, 69, 71, 71, 73, 78, 76, 73, 68, 64, 66, 61, 69, 81]
const LENGTHS = [0.5, 0.25, 0.25, 0.75, 1, 0.5, 0.5, 0.25, 2, 0.5, 0.75]
const RESTS = new Map([[24, 1.2], [47, 7], [80, 3.5]])

function song(): Scene {
  const notes: Note[] = []
  let at = 1.5
  for (let index = 0; index < 110; index++) {
    const length = LENGTHS[index % LENGTHS.length]
    notes.push({ start: at, end: at + length * 0.9, midi: MELODY[(index + Math.floor(index / 24) * 5) % MELODY.length] })
    at += length + (RESTS.get(index) ?? 0)
  }
  return { notes, levels: Array.from({ length: Math.ceil(at * 20) }, (_, index) => (index * 7 % 20) / 20), levelRate: 20 }
}

export const SONG = song()
export const SONG_END = SONG.notes.at(-1)?.end ?? 0
export const LOOK: Look = { shade: [[0, 'dark'], [20, 'light'], [50, 'dark']], opacity: 90 }
export const SQUARES = ['radar', 'graph', 'trail'] as const
export const WIDES = ['bars', 'heat', 'rhythm'] as const
const SQUARE_VIEWS = [...SQUARES, 'ring', 'spectrum', 'ridge', 'wave'] as const
const isSquare = (view: View): view is typeof SQUARE_VIEWS[number] => SQUARE_VIEWS.some((name) => name === view)

export function painterOf(view: View, box: Box, style: LiveStyle, scene: Scene = SONG): SlotPainter {
  const boxes = { square: [...box] as LayerBox, wide: [...box] as LayerBox }
  const [painter] = isSquare(view) ? slotPainters(scene, view, 'off', boxes, style) : slotPainters(scene, 'off', view, boxes, style)
  return painter
}

export function recorder(letter = 7): { context: Surface; calls: Call[] } {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const target: Record<string, unknown> = Object.fromEntries(METHODS.map((name) => [name, (...args: unknown[]) => { calls.push([name, ...args]) }]))
  target.getTransform = () => ({ a: 1 })
  target.measureText = (body: string) => ({ width: body.length * letter, fontBoundingBoxAscent: 9, fontBoundingBoxDescent: 3 })
  const context = new Proxy(target, {
    get: (object, key: string) => key in object ? object[key] : state[key],
    set: (_, key: string, value: unknown) => { state[key] = value; calls.push(['set', key, value]); return true }
  })
  return { context: context as unknown as Surface, calls }
}

export function moments(step: number): number[] {
  return Array.from({ length: Math.ceil((SONG_END + 3) / step) }, (_, index) => index * step)
}

function rounded(_: string, value: unknown): unknown {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : value
}

export function callHash(painter: SlotPainter, step: number, exact = false): string {
  const hash = createHash('sha256')
  for (const moment of moments(step)) {
    const { context, calls } = recorder()
    painter.paint(context, LOOK, moment)
    hash.update(JSON.stringify(calls, exact ? undefined : rounded))
  }
  return hash.digest('hex').slice(0, 16)
}

class FakeSheet {
  constructor(readonly width: number, readonly height: number) {}
  getContext() { return { putImageData: () => undefined } }
}

class FakeImageData {
  constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
}

export const DOT_GLOBALS = { OffscreenCanvas: FakeSheet, ImageData: FakeImageData }

export function pixelHash(painter: SlotPainter, step: number): string {
  const hash = createHash('sha256')
  const { canvas } = painter as unknown as { canvas: { pixels: Uint8ClampedArray } }
  for (const moment of moments(step)) {
    paintFrame(recorder().context, [painter], { ...LOOK, recolor: TERMINAL }, moment, 2, () => null)
    hash.update(canvas.pixels)
  }
  return hash.digest('hex').slice(0, 16)
}

export const KEPT: readonly (readonly [View, Box])[] = [
  ...SQUARES.map((view) => [view, [40, 448, 300, 708]] as const),
  ...WIDES.flatMap((view) => [[view, [316, 598, 1240, 708]], [view, [40, 598, 1240, 708]]] as const)
]

export function keptHashes(exact = false): Record<string, string> {
  return Object.fromEntries(KEPT.flatMap(([view, box]) => {
    const dots = painterOf(view, box, 'dots')
    const name = `${view} ${box.join(',')}`
    return [
      [`${name} smooth`, callHash(painterOf(view, box, 'smooth'), 0.05, exact)],
      [`${name} dots`, callHash(dots, 0.05, exact)],
      [`${name} pixels`, pixelHash(dots, 0.5)]
    ]
  }))
}
