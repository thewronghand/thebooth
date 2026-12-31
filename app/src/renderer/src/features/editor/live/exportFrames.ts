import { ApiError, type Api, type LayerTile, type SlotName, type VisualizerFrameSpec } from '@/lib/api'
import { lookOf, sceneOf, slotPainters } from './live'
import { SLOTS, savedSources } from '../visualizer'
import type { Look, Surface } from './look'
import { paintFrame, type FadeLayer, type SlotPainter } from './slot'
import { trackerTints } from './trackerTint'

export const IN_FLIGHT = 2

export interface FrameCanvas {
  context: Surface & Pick<CanvasRenderingContext2D, 'getImageData'>
  layer(width: number, height: number): FadeLayer | null
}

export type SendBatch = (seq: number, body: Uint8Array<ArrayBuffer>) => Promise<void>

export interface FrameClock { seconds: number }

function frameTints(spec: VisualizerFrameSpec, clock: FrameClock) {
  const loops = spec.backdrop_loops ?? {}
  const time = (slot: SlotName): number => loops[slot] ? clock.seconds % loops[slot] : 0
  return trackerTints(spec, { backed: SLOTS.filter((slot) => loops[slot] !== undefined), colors: spec.tracker_colors ?? {}, time })
}

export function framePainters(spec: VisualizerFrameSpec, clock: FrameClock): SlotPainter[] {
  const notes = spec.notes.map(([start, end, midi]) => ({ start, end, midi }))
  const drawing = { second: spec.second_view, third: spec.third_view, fourth: spec.fourth_view, fifth: spec.fifth_view, sixth: spec.sixth_view, sources: savedSources(spec), dots: spec.dots, tints: frameTints(spec, clock) }
  return slotPainters(sceneOf(notes, spec), spec.square_view, spec.wide_view, spec.boxes, spec.style, drawing)
}

export function frameLook(spec: VisualizerFrameSpec): Look {
  return lookOf(spec, spec.opacity, spec.style, spec.outlines_off)
}

function packTile(body: Uint8Array<ArrayBuffer>, at: number, frameWidth: number, tile: LayerTile, pixels: Uint8ClampedArray): void {
  const rowBytes = tile.width * 4
  const target = at + (tile.y * frameWidth + tile.x) * 4
  if (tile.x === 0 && tile.width === frameWidth) { body.set(pixels, target); return }
  for (let row = 0; row < tile.height; row += 1) {
    body.set(pixels.subarray(row * rowBytes, (row + 1) * rowBytes), target + row * frameWidth * 4)
  }
}

export interface FrameDrawing { painters: readonly SlotPainter[]; look: Look; clock: FrameClock }

export function frameDrawing(spec: VisualizerFrameSpec): FrameDrawing {
  const clock = { seconds: 0 }
  return { painters: framePainters(spec, clock), look: frameLook(spec), clock }
}

export function drawBatch(spec: VisualizerFrameSpec, canvas: FrameCanvas, { painters, look, clock }: FrameDrawing, seq: number): Uint8Array<ArrayBuffer> {
  const { width, height, box: [left, top], frame: [frameWidth, frameHeight], tiles } = spec.layer
  const factor = spec.factor
  const first = seq * spec.batch
  const count = Math.min(spec.batch, spec.frames - first)
  const frameBytes = frameWidth * frameHeight * 4
  const body = new Uint8Array(count * frameBytes)
  const { context } = canvas
  for (let index = 0; index < count; index += 1) {
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, width, height)
    context.setTransform(factor, 0, 0, factor, -left * factor, -top * factor)
    clock.seconds = (first + index) / spec.fps
    paintFrame(context, painters, look, clock.seconds, factor, (w, h) => canvas.layer(w, h))
    for (const tile of tiles) {
      const pixels = context.getImageData(tile.to_x, tile.to_y, tile.width, tile.height).data
      packTile(body, index * frameBytes, frameWidth, tile, pixels)
    }
  }
  return body
}

export async function sendFrames(spec: VisualizerFrameSpec, canvas: FrameCanvas, send: SendBatch, signal: AbortSignal): Promise<void> {
  const drawing = frameDrawing(spec)
  const batches = Math.ceil(spec.frames / spec.batch)
  const inFlight = new Set<Promise<void>>()
  const failures: unknown[] = []
  for (let seq = 0; seq < batches; seq += 1) {
    signal.throwIfAborted()
    while (inFlight.size >= IN_FLIGHT && failures.length === 0) await Promise.race(inFlight)
    if (failures.length > 0) break
    const body = drawBatch(spec, canvas, drawing, seq)
    const sent: Promise<void> = send(seq, body)
      .catch((error: unknown) => { failures.push(error) })
      .finally(() => { inFlight.delete(sent) })
    inFlight.add(sent)
  }
  while (inFlight.size > 0 && failures.length === 0) await Promise.race(inFlight)
  if (failures.length > 0) throw failures[0]
}

export const FONT_FAILED = '글꼴을 불러오지 못했습니다.'

export interface ExportRun {
  api: Pick<Api, 'getVisualizerRequest' | 'postVisualizerFrames' | 'failVisualizerRequest'>
  loadFonts(): Promise<void>
  canvas(spec: VisualizerFrameSpec): FrameCanvas
}

export async function runExport(id: string, { api, loadFonts, canvas }: ExportRun): Promise<void> {
  const controller = new AbortController()
  try {
    const spec = await api.getVisualizerRequest(id)
    await loadFonts().catch(() => { throw new Error(FONT_FAILED) })
    await sendFrames(spec, canvas(spec), async (seq, body) => { await api.postVisualizerFrames(id, seq, body, controller.signal) }, controller.signal)
  } catch (error) {
    controller.abort()
    if (error instanceof ApiError && error.status === 409) return
    await api.failVisualizerRequest(id, error instanceof Error ? error.message : String(error)).catch(() => undefined)
  }
}
