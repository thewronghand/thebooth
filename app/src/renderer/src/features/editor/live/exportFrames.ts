import { ApiError, type Api, type VisualizerFrameSpec } from '@/lib/api'
import { Radar } from './radar'
import type { Context, Look } from './look'
import { paintFrame, type FadeLayer, type SlotPainter } from './slot'

export const IN_FLIGHT = 2

export interface FrameCanvas {
  context: Context & Pick<CanvasRenderingContext2D, 'getImageData'>
  layer(width: number, height: number): FadeLayer | null
}

export type SendBatch = (seq: number, body: Uint8Array<ArrayBuffer>) => Promise<void>

export function framePainters(spec: VisualizerFrameSpec): SlotPainter[] {
  if (spec.square_view !== 'radar' || spec.notes.length === 0) return []
  const notes = spec.notes.map(([start, end, midi]) => ({ start, end, midi }))
  return [new Radar({ notes, levels: spec.levels, levelRate: spec.level_rate }, spec.boxes.square)]
}

export function frameLook(spec: VisualizerFrameSpec): Look {
  return { shade: spec.shade.length > 0 ? spec.shade : [[0, 'dark']], opacity: spec.opacity }
}

export function drawBatch(spec: VisualizerFrameSpec, canvas: FrameCanvas, painters: readonly SlotPainter[], look: Look, seq: number): Uint8Array<ArrayBuffer> {
  const { width, height, box: [left, top] } = spec.layer
  const factor = spec.factor
  const first = seq * spec.batch
  const count = Math.min(spec.batch, spec.frames - first)
  const frameBytes = width * height * 4
  const body = new Uint8Array(count * frameBytes)
  const { context } = canvas
  for (let index = 0; index < count; index += 1) {
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, width, height)
    context.setTransform(factor, 0, 0, factor, -left * factor, -top * factor)
    paintFrame(context, painters, look, (first + index) / spec.fps, factor, (w, h) => canvas.layer(w, h))
    body.set(context.getImageData(0, 0, width, height).data, index * frameBytes)
  }
  return body
}

export async function sendFrames(spec: VisualizerFrameSpec, canvas: FrameCanvas, send: SendBatch, signal: AbortSignal): Promise<void> {
  const painters = framePainters(spec)
  const look = frameLook(spec)
  const batches = Math.ceil(spec.frames / spec.batch)
  const inFlight = new Set<Promise<void>>()
  const failures: unknown[] = []
  for (let seq = 0; seq < batches; seq += 1) {
    signal.throwIfAborted()
    while (inFlight.size >= IN_FLIGHT && failures.length === 0) await Promise.race(inFlight)
    if (failures.length > 0) break
    const body = drawBatch(spec, canvas, painters, look, seq)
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
