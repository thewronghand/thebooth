import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VisualizerFrameSpec, VisualizerRequests, VisualizerStyle } from '@/lib/api'
import { ApiError } from '@/lib/api'
import { FONT_FAILED, IN_FLIGHT, drawBatch, frameDrawing, frameLook, framePainters, runExport, sendFrames, type FrameCanvas, type SendBatch } from '@/features/editor/live/exportFrames'
import { Bars } from '@/features/editor/live/bars'
import { Dots } from '@/features/editor/live/dots'
import { Graph } from '@/features/editor/live/graph'
import { Heat } from '@/features/editor/live/heat'
import { livePainters, lookOf } from '@/features/editor/live/live'
import { Radar } from '@/features/editor/live/radar'
import { Rhythm } from '@/features/editor/live/rhythm'
import { paintFrame } from '@/features/editor/live/slot'
import { Trail } from '@/features/editor/live/trail'
import { CRASHED, RETRY_MS, watchVisualizerExports, type ExportEnding, type RunningExport } from '@/features/editor/live/visualizerExports'
import { CANVAS } from './fixtures/canvasColors'

const spec: VisualizerFrameSpec = {
  id: 'r1',
  notes: [[0.1, 0.5, 60], [0.6, 1.2, 64]],
  levels: [0.2, 0.4],
  level_rate: 20,
  square_source: 'both',
  second_source: 'both',
  third_source: 'both',
  fourth_source: 'both',
  fifth_source: 'both',
  shade: [],
  boxes: { square: [40, 448, 300, 708], wide: [316, 598, 1240, 708] },
  square_view: 'radar',
  wide_view: 'off',
  style: 'smooth',
  dots: false,
  opacity: 60,
  outlines_off: [],
  factor: 1.5,
  layer: { box: [40, 448, 300, 708], width: 3, height: 2, frame: [3, 2], tiles: [{ x: 0, y: 0, width: 3, height: 2, to_x: 0, to_y: 0 }] },
  frames: 20,
  fps: 30,
  batch: 8
}

type Call = readonly [string, ...unknown[]]

function fakeCanvas(): { canvas: FrameCanvas; calls: Call[] } {
  const calls: Call[] = []
  let frame = 0
  const state: Record<string, unknown> = { font: '10px sans-serif' }
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]) }
  const methods = ['save', 'restore', 'beginPath', 'rect', 'clip', 'fillRect', 'strokeRect', 'clearRect', 'moveTo', 'lineTo', 'quadraticCurveTo', 'arc', 'roundRect', 'stroke', 'fill', 'fillText', 'strokeText', 'setTransform', 'translate', 'scale', 'drawImage']
  const target: Record<string, unknown> = Object.fromEntries(methods.map((name) => [name, record(name)]))
  target.measureText = (body: string) => ({ width: body.length * 7, fontBoundingBoxAscent: 9, fontBoundingBoxDescent: 3 })
  target.getTransform = () => ({ a: 1.5 })
  target.getImageData = (...args: number[]) => {
    calls.push(['getImageData', ...args])
    frame += 1
    return { data: new Uint8ClampedArray(args[2] * args[3] * 4).fill(frame) }
  }
  const context = new Proxy(target, {
    get: (object, key: string) => key in object ? object[key] : state[key],
    set: (_, key: string, value: unknown) => { state[key] = value; return true }
  })
  return { canvas: { context: context as unknown as FrameCanvas['context'], layer: () => null }, calls }
}

const COLORS = ['fillStyle', 'strokeStyle']
function paintedColors() {
  const painted: unknown[] = []
  const gradient = { addColorStop: (at: number, value: string) => { painted.push([at, value]) } }
  const target: Record<string, unknown> = {}
  const context = new Proxy(target, {
    get: (object, key: string) => {
      if (key in object) return object[key]
      if (key === 'measureText') return () => ({ width: 7, fontBoundingBoxAscent: 9, fontBoundingBoxDescent: 3 })
      if (key === 'getTransform') return () => ({ a: 1 })
      if (key === 'getImageData') return (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) })
      return key.startsWith('create') ? () => gradient : () => {}
    },
    set: (object, key: string, value: unknown) => { object[key] = value; if (COLORS.includes(key) && typeof value === 'string') painted.push(value); return true }
  })
  vi.stubGlobal('ImageData', class { constructor(readonly pixels: Uint8ClampedArray) {} })
  vi.stubGlobal('OffscreenCanvas', class { getContext() { return { putImageData: (data: { pixels: Uint8ClampedArray }) => { painted.push(Buffer.from(data.pixels).toString('base64')) } } } })
  return { painted, context: context as unknown as FrameCanvas['context'] }
}

function deferred(): { promise: Promise<void>; resolve: () => void; reject: (error: unknown) => void } {
  let resolve: () => void = () => {}
  let reject: (error: unknown) => void = () => {}
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

afterEach(() => { vi.unstubAllGlobals() })

const painters = (drawn: VisualizerFrameSpec) => framePainters(drawn, { seconds: 0 })

describe('내보내기용 비주얼라이저 프레임', () => {
  it('계기 가득 명세는 여섯 칸을 모두 저마다의 자리에 그린다', () => {
    const boxes = { ...spec.boxes, second: [296, 224, 644, 432], third: [844, 28, 1024, 196], fourth: [1052, 28, 1252, 196], fifth: [672, 224, 936, 432] } as VisualizerFrameSpec['boxes']
    const gauge: VisualizerFrameSpec = { ...spec, wide_view: 'bars', second_view: 'ridge', third_view: 'ring', fourth_view: 'spectrum', fifth_view: 'wave', boxes }
    const placed = (drawn: VisualizerFrameSpec) => painters(drawn).map(({ box }) => box)
    expect(new Set(placed(gauge))).toEqual(new Set(Object.values(boxes)))
    expect(placed({ ...gauge, fifth_view: 'off' })).not.toContainEqual(boxes.fifth)
  })
  it('세로 계기판 명세는 여섯째 작은 칸까지 일곱 칸을 그린다', () => {
    const boxes = { ...spec.boxes, second: [28, 900, 340, 1100], third: [352, 900, 692, 1100], fourth: [28, 1108, 236, 1328], fifth: [256, 1108, 464, 1328], sixth: [484, 1108, 692, 1328] } as VisualizerFrameSpec['boxes']
    const panel: VisualizerFrameSpec = { ...spec, wide_view: 'bars', second_view: 'graph', third_view: 'ring', fourth_view: 'wave', fifth_view: 'vector', sixth_view: 'spectrum', sixth_source: 'mr', boxes }
    expect(new Set(painters(panel).map(({ box }) => box))).toEqual(new Set(Object.values(boxes)))
  })
  it('그림 크게 명세는 둘째 네모 칸 없이 네 칸을 그린다', () => {
    const boxes = { square: [876, 28, 1252, 232], wide: [876, 260, 1252, 428], third: [876, 456, 1050, 654], fourth: [1078, 456, 1252, 654] } as VisualizerFrameSpec['boxes']
    const scene: VisualizerFrameSpec = { ...spec, square_view: 'graph', wide_view: 'rhythm', third_view: 'spectrum', fourth_view: 'ring', boxes }
    const placed = painters(scene).map(({ box }) => box)
    expect(placed).toHaveLength(4)
    expect(new Set(placed)).toEqual(new Set(Object.values(boxes)))
  })
  it('세로 그림 명세는 세 칸을 그린다', () => {
    const second = [962, 346, 1252, 636] as [number, number, number, number]
    const tall: VisualizerFrameSpec = { ...spec, wide_view: 'bars', second_view: 'graph', boxes: { ...spec.boxes, second }, layout: { name: 'tall', picture: [28, 28, 268, 636], canvas: CANVAS, panels_stay: true } }
    expect(painters(tall).map(({ box }) => box)).toEqual([spec.boxes.square, spec.boxes.wide, second])
    expect(frameLook(tall)).not.toHaveProperty('bare')
    expect(frameLook({ ...tall, outlines_off: ['lyrics', 'second'] }).bare).toEqual([second])
  })
  const styles: readonly (readonly [VisualizerStyle, boolean])[] = (['smooth', 'dots', 'rpg'] as const).flatMap((style) => [[style, false], [style, true]] as const)
  const views = [['radar', 'bars'], ['graph', 'heat'], ['trail', 'rhythm']] as const
  it.each(styles.flatMap(([style, dots]) => (['dark', 'light'] as const).flatMap((tone) => views.map(([square, wide]) => ({ style, dots, tone, square, wide })))))('$style 도트 $dots $tone $square + $wide 한 프레임은 미리보기와 같은 색으로 그린다', ({ style, dots, tone, square, wide }) => {
    const drawn: VisualizerFrameSpec = { ...spec, style, dots, shade: [[0, tone]], square_view: square, wide_view: wide, factor: 1, frames: 25, batch: 1, layer: { box: [0, 0, 1280, 720], width: 1280, height: 720, frame: [1, 1], tiles: [{ x: 0, y: 0, width: 1, height: 1, to_x: 0, to_y: 0 }] } }
    const exported = paintedColors()
    drawBatch(drawn, { context: exported.context, layer: () => null }, frameDrawing(drawn), 24)
    const preview = paintedColors()
    paintFrame(preview.context, livePainters(drawn, square, wide, 0, style, { dots }), lookOf(drawn, drawn.opacity, style), 24 / 30, 1, () => null)
    expect(preview.painted.length).toBeGreaterThanOrEqual(2)
    expect(exported.painted).toEqual(preview.painted)
  })

  it('묶음마다 레이어 상자 기준 변환으로 프레임을 그리고 순서대로 이어 붙인다', () => {
    const { canvas, calls } = fakeCanvas()
    const body = drawBatch(spec, canvas, frameDrawing(spec), 2)
    expect(body).toHaveLength(4 * 3 * 2 * 4)
    expect([body[0], body[24], body[48], body[72]]).toEqual([1, 2, 3, 4])
    const transforms = calls.filter((call) => call[0] === 'setTransform')
    expect(transforms[0]).toEqual(['setTransform', 1, 0, 0, 1, 0, 0])
    expect(transforms[1]).toEqual(['setTransform', 1.5, 0, 0, 1.5, -60, -672])
    expect(calls.filter((call) => call[0] === 'getImageData')[0]).toEqual(['getImageData', 0, 0, 3, 2])
    expect(calls.filter((call) => call[0] === 'clearRect')[0]).toEqual(['clearRect', 0, 0, 3, 2])
  })

  it('묶음 안 프레임은 전체 순번/fps 시각으로 그린다', () => {
    const { canvas } = fakeCanvas()
    const moments: number[] = []
    const painter = { box: [40, 448, 300, 708] as const, spans: [[0, 100]] as const, trail: 0, paint: (_context: unknown, _look: unknown, moment: number) => { moments.push(moment) } }
    drawBatch(spec, canvas, { ...frameDrawing(spec), painters: [painter] }, 2)
    expect(moments).toEqual([16 / 30, 17 / 30, 18 / 30, 19 / 30])
  })

  it('네모 칸 스타일대로 그리고, 칸을 끄거나 음표가 없으면 빈 프레임이고, 색 전환이 없으면 어두운 색으로 본다', () => {
    expect(painters({ ...spec, square_view: 'off' })).toEqual([])
    expect(painters({ ...spec, notes: [] })).toEqual([])
    expect(painters(spec).map((painter) => painter.constructor)).toEqual([Radar])
    expect(painters({ ...spec, square_view: 'graph' }).map((painter) => painter.constructor)).toEqual([Graph])
    expect(painters({ ...spec, square_view: 'trail' }).map((painter) => painter.constructor)).toEqual([Trail])
    expect(painters({ ...spec, square_view: 'trail' })[0].box).toEqual(spec.boxes.square)
    expect(frameLook(spec)).toEqual({ shade: [[0, 'dark']], opacity: 60 })
  })

  it('칸마다 고른 소리로 그린다', () => {
    const wave = (level: number) => ({ wave: { rate: 2000, data: btoa(String.fromCharCode(...Array.from({ length: 4000 }, () => level))) } })
    const heard = { ...spec, square_view: 'wave' as const, sound: { vocals: wave(255), mr: wave(0) } }
    const [vocals, mr, neither] = (['vocals', 'mr', 'both'] as const).map((square_source) => painters({ ...heard, square_source })[0] as unknown as { wave: { sample(index: number): number } })
    expect([vocals.wave.sample(9), mr.wave.sample(9), neither.wave.sample(9)]).toEqual([1, -1, 0])
  })

  it('길쭉한 칸도 받은 칸 자리에 그리고, 두 칸을 고르면 네모 칸 다음에 길쭉한 칸을 그린다', () => {
    const both = painters({ ...spec, wide_view: 'bars' })
    expect(both.map((painter) => painter.constructor)).toEqual([Radar, Bars])
    expect(both.map((painter) => painter.box)).toEqual([spec.boxes.square, spec.boxes.wide])
    expect(painters({ ...spec, square_view: 'graph', wide_view: 'heat' }).map((painter) => painter.constructor)).toEqual([Graph, Heat])
    const alone = painters({ ...spec, square_view: 'off', wide_view: 'rhythm', boxes: { ...spec.boxes, wide: [40, 598, 1240, 708] } })
    expect(alone.map((painter) => painter.constructor)).toEqual([Rhythm])
    expect(alone[0].box).toEqual([40, 598, 1240, 708])
  })

  it.each(['dots', 'rpg'] as const)('%s 그림체는 같은 스타일을 도트로 감싼다', (style) => {
    const drawn = painters({ ...spec, wide_view: 'heat', dots: true, style })
    expect(drawn.map((painter) => painter instanceof Dots && painter.painter.constructor)).toEqual([Radar, Heat])
  })

  it('두 칸 레이어는 두 칸을 감싸는 상자 기준으로 변환해 두 칸을 모두 그린다', () => {
    const wide: VisualizerFrameSpec = { ...spec, wide_view: 'heat', layer: { box: [40, 448, 1240, 708], width: 3, height: 2, frame: [3, 2], tiles: [{ x: 0, y: 0, width: 3, height: 2, to_x: 0, to_y: 0 }] } }
    const { canvas, calls } = fakeCanvas()
    drawBatch(wide, canvas, frameDrawing(wide), 1)
    expect(calls.filter((call) => call[0] === 'setTransform')[1]).toEqual(['setTransform', 1.5, 0, 0, 1.5, -60, -672])
    const panels = calls.filter((call) => call[0] === 'strokeRect').slice(0, 2)
    expect(panels).toEqual([['strokeRect', 40.5, 448.5, 259, 259], ['strokeRect', 316.5, 598.5, 923, 109]])
  })

  it('레이어 전체를 그린 뒤 조각마다 레이어 자리에서 읽어 보낼 프레임의 조각 자리에 담는다', () => {
    const tiles = [
      { x: 0, y: 0, width: 2, height: 3, to_x: 0, to_y: 0 },
      { x: 2, y: 0, width: 2, height: 1, to_x: 3, to_y: 2 },
      { x: 2, y: 1, width: 1, height: 1, to_x: 5, to_y: 2 }
    ]
    const packed: VisualizerFrameSpec = { ...spec, wide_view: 'bars', layer: { box: [40, 448, 1240, 708], width: 6, height: 3, frame: [4, 3], tiles } }
    const { canvas, calls } = fakeCanvas()
    const body = drawBatch(packed, canvas, frameDrawing(packed), 2)
    expect(body).toHaveLength(4 * 4 * 3 * 4)
    expect(calls.filter((call) => call[0] === 'clearRect')[0]).toEqual(['clearRect', 0, 0, 6, 3])
    expect(calls.filter((call) => call[0] === 'setTransform')[1]).toEqual(['setTransform', 1.5, 0, 0, 1.5, -60, -672])
    expect(calls.filter((call) => call[0] === 'getImageData').slice(0, 3)).toEqual([['getImageData', 0, 0, 2, 3], ['getImageData', 3, 2, 2, 1], ['getImageData', 5, 2, 1, 1]])
    const pixel = (frame: number, x: number, y: number) => body[(frame * 4 * 3 + y * 4 + x) * 4]
    expect([0, 1, 2, 3].map((x) => pixel(0, x, 0))).toEqual([1, 1, 2, 2])
    expect([0, 1, 2, 3].map((x) => pixel(0, x, 1))).toEqual([1, 1, 3, 0])
    expect([0, 1, 2, 3].map((x) => pixel(0, x, 2))).toEqual([1, 1, 0, 0])
    expect([pixel(1, 0, 0), pixel(1, 2, 0), pixel(1, 2, 1)]).toEqual([4, 5, 6])
  })

  it('보내는 중인 묶음은 IN_FLIGHT개까지만 두고 모든 묶음을 순번과 함께 보낸다', async () => {
    const { canvas } = fakeCanvas()
    const pending: { seq: number; done: () => void }[] = []
    let most = 0
    const send = vi.fn<SendBatch>((seq) => {
      const wait = deferred()
      pending.push({ seq, done: wait.resolve })
      most = Math.max(most, pending.length)
      return wait.promise.then(() => { pending.splice(pending.findIndex((item) => item.seq === seq), 1) })
    })
    const run = sendFrames({ ...spec, frames: 50 }, canvas, send, new AbortController().signal)
    for (let round = 0; round < 20 && send.mock.calls.length < 7; round += 1) {
      await Promise.resolve()
      if (pending.length >= IN_FLIGHT) pending[0].done()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    while (pending.length > 0) { pending[0].done(); await new Promise((resolve) => setTimeout(resolve, 0)) }
    await run
    expect(most).toBe(IN_FLIGHT)
    expect(send.mock.calls.map(([seq]) => seq)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(send.mock.calls[6][1].length).toBe(2 * 3 * 2 * 4)
  })

  it('첫 거절에서 보내는 중인 나머지를 기다리지 않고 바로 끝난다', async () => {
    const { canvas } = fakeCanvas()
    const refused = new ApiError(400, '이미 받은 묶음입니다.')
    const send = vi.fn<SendBatch>((seq) => seq === 1 ? Promise.reject(refused) : new Promise<void>(() => {}))
    await expect(sendFrames({ ...spec, frames: 200 }, canvas, send, new AbortController().signal)).rejects.toBe(refused)
  })

  it('한 묶음이라도 거절되면 더 그리지 않고 그 오류로 끝난다', async () => {
    const { canvas } = fakeCanvas()
    const refused = new ApiError(409, '내보내기가 끝났거나 취소되었습니다.')
    const send = vi.fn<SendBatch>((seq) => seq === 1 ? Promise.reject(refused) : Promise.resolve())
    await expect(sendFrames({ ...spec, frames: 200 }, canvas, send, new AbortController().signal)).rejects.toBe(refused)
    expect(send.mock.calls.length).toBeLessThanOrEqual(IN_FLIGHT + 1)
  })
})

describe('그리기 작업 하나', () => {
  function run(overrides: { fonts?: () => Promise<void>; post?: () => Promise<{ ok: true }>; spec?: () => Promise<VisualizerFrameSpec> } = {}) {
    const api = {
      getVisualizerRequest: vi.fn(overrides.spec ?? (() => Promise.resolve(spec))),
      postVisualizerFrames: vi.fn(overrides.post ?? (() => Promise.resolve({ ok: true as const }))),
      failVisualizerRequest: vi.fn(() => Promise.resolve({ ok: true as const }))
    }
    const order: string[] = []
    const loadFonts = vi.fn(async () => { order.push('fonts'); await (overrides.fonts ?? (() => Promise.resolve()))() })
    const canvas = vi.fn(() => { order.push('canvas'); return fakeCanvas().canvas })
    return { api, order, done: runExport('r1', { api, loadFonts, canvas }) }
  }

  it('글꼴을 먼저 불러온 뒤 모든 묶음을 보낸다', async () => {
    const { api, order, done } = run()
    await done
    expect(order).toEqual(['fonts', 'canvas'])
    expect(api.postVisualizerFrames.mock.calls.map((call) => (call as unknown[])[1])).toEqual([0, 1, 2])
    expect(api.failVisualizerRequest).not.toHaveBeenCalled()
  })

  it('글꼴을 못 불러오면 그리지 않고 내보내기 실패를 알린다', async () => {
    const { api, done } = run({ fonts: () => Promise.reject(new Error('network')) })
    await done
    expect(api.postVisualizerFrames).not.toHaveBeenCalled()
    expect(api.failVisualizerRequest).toHaveBeenCalledWith('r1', FONT_FAILED)
  })

  it('내보내기가 끝났거나 취소되어 거절(409)되면 실패를 알리지 않고 멈춘다', async () => {
    const { api, done } = run({ post: () => Promise.reject(new ApiError(409, '내보내기가 끝났거나 취소되었습니다.')) })
    await done
    expect(api.failVisualizerRequest).not.toHaveBeenCalled()
  })

  it('실패하면 보내는 중인 요청을 바로 끊는다', async () => {
    const signals: AbortSignal[] = []
    const api = {
      getVisualizerRequest: vi.fn(() => Promise.resolve({ ...spec, frames: 200 })),
      postVisualizerFrames: vi.fn((_id: string, seq: number, _body: Uint8Array<ArrayBuffer>, signal?: AbortSignal) => {
        if (signal) signals.push(signal)
        return seq === 1 ? Promise.reject(new ApiError(408, '앞 묶음이 오지 않았습니다.')) : new Promise<{ ok: true }>(() => {})
      }),
      failVisualizerRequest: vi.fn(() => Promise.resolve({ ok: true as const }))
    }
    await runExport('r1', { api, loadFonts: () => Promise.resolve(), canvas: () => fakeCanvas().canvas })
    expect(signals.length).toBeGreaterThan(0)
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    expect(api.failVisualizerRequest).toHaveBeenCalledWith('r1', '앞 묶음이 오지 않았습니다.')
  })

  it('그 밖의 오류는 메시지와 함께 실패를 알린다', async () => {
    const { api, done } = run({ post: () => Promise.reject(new ApiError(400, '묶음 크기가 맞지 않습니다.')) })
    await done
    expect(api.failVisualizerRequest).toHaveBeenCalledWith('r1', '묶음 크기가 맞지 않습니다.')
  })
})

function waiter(answers: VisualizerRequests[]) {
  const queue = [...answers]
  const calls: number[] = []
  const api = {
    waitVisualizerRequests: vi.fn((after: number, signal?: AbortSignal) => {
      calls.push(after)
      const next = queue.shift()
      if (next) return Promise.resolve(next)
      return new Promise<VisualizerRequests>((_, reject) => { signal?.addEventListener('abort', () => reject(new Error('aborted'))) })
    }),
    failVisualizerRequest: vi.fn(() => Promise.resolve({ ok: true as const }))
  }
  return { api, calls }
}

function job(): RunningExport & { finish: (ending: ExportEnding) => void } {
  let finish: (ending: ExportEnding) => void = () => {}
  const done = new Promise<ExportEnding>((resolve) => { finish = resolve })
  return { done, stop: vi.fn(), finish }
}

async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('앱 수준 비주얼라이저 내보내기 관리', () => {
  it('새 요청마다 그리기 작업을 한 번만 띄우고, 목록에서 사라지면 멈춘다', async () => {
    const one = job()
    const { api, calls } = waiter([
      { version: 1, requests: [{ id: 'a', frames: 10 }] },
      { version: 2, requests: [{ id: 'a', frames: 10 }] },
      { version: 3, requests: [] }
    ])
    const spawn = vi.fn(() => one)
    const controller = new AbortController()
    void watchVisualizerExports(api, spawn, controller.signal)
    await settle()
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(spawn).toHaveBeenCalledWith('a')
    expect(one.stop).toHaveBeenCalledTimes(1)
    expect(calls).toEqual([-1, 1, 2, 3])
    controller.abort()
  })

  it('그리기 작업이 죽으면 내보내기에 실패를 알리고, 정상으로 끝나면 알리지 않는다', async () => {
    const crashed = job(); const finished = job()
    const { api } = waiter([{ version: 1, requests: [{ id: 'a', frames: 10 }, { id: 'b', frames: 10 }] }])
    const controller = new AbortController()
    void watchVisualizerExports(api, (id) => id === 'a' ? crashed : finished, controller.signal)
    await settle()
    crashed.finish('crashed'); finished.finish('finished')
    await settle()
    expect(api.failVisualizerRequest).toHaveBeenCalledTimes(1)
    expect(api.failVisualizerRequest).toHaveBeenCalledWith('a', CRASHED)
    controller.abort()
  })

  it('연결이 끊겨 다시 시도해도 중단 신호에 대기 리스너가 쌓이지 않는다', async () => {
    vi.useFakeTimers()
    try {
      const controller = new AbortController()
      let live = 0
      const add = controller.signal.addEventListener.bind(controller.signal)
      const remove = controller.signal.removeEventListener.bind(controller.signal)
      vi.spyOn(controller.signal, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => { if (type === 'abort') live += 1; add(type, listener, options) })
      vi.spyOn(controller.signal, 'removeEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => { if (type === 'abort') live -= 1; remove(type, listener, options) })
      const api = { waitVisualizerRequests: vi.fn(() => Promise.reject(new Error('offline'))), failVisualizerRequest: vi.fn(() => Promise.resolve({ ok: true as const })) }
      void watchVisualizerExports(api, () => job(), controller.signal)
      for (let index = 0; index < 20; index += 1) await vi.advanceTimersByTimeAsync(RETRY_MS)
      expect(api.waitVisualizerRequests.mock.calls.length).toBeGreaterThan(10)
      expect(live).toBeLessThanOrEqual(3)
      controller.abort()
    } finally {
      vi.useRealTimers()
    }
  })

  it('관리를 끝내면(앱 세션 종료) 돌던 그리기 작업을 모두 멈춘다', async () => {
    const running = job()
    const { api } = waiter([{ version: 1, requests: [{ id: 'a', frames: 10 }] }])
    const controller = new AbortController()
    const watching = watchVisualizerExports(api, () => running, controller.signal)
    await settle()
    controller.abort()
    await watching
    expect(running.stop).toHaveBeenCalledTimes(1)
  })
})
