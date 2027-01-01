import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SlotBackdrop, SoundSource, SourceSound, SquareView, VisualizerScene, VisualizerStyle, WideView } from '@/lib/api'
import { livePainters, lookOf } from '@/features/editor/live/live'
import { paintFrame } from '@/features/editor/live/slot'
import { SlotDrawing, pictureArea } from '@/features/editor/live/slotDrawing'
import type { SlotAnswer, SlotMessage, SlotScene, Views } from '@/features/editor/live/slotMessages'
import { slotScenes } from '@/features/editor/live/slotScenes'
import { trackerTints, type TrackerScreen } from '@/features/editor/live/trackerTint'
import { SQUARE_VIEWS, WIDE_VIEWS } from '@/features/editor/visualizer'
import { CANVAS } from './fixtures/canvasColors'
import { Matrix, Trace } from './fixtures/canvasGeometry'
import { SONG, recorder, type Call } from './fixtures/liveCalls'
import { FakeBitmap } from './fixtures/slotWorkers'

let log: Call[] = []
const named = (value: unknown): unknown => typeof value === 'object' && value !== null ? value.constructor.name : value
const noted = (calls: readonly Call[]) => calls.map(([name, ...args]) => [name, ...args.map(named)])

function shared(canvas: object = {}): CanvasRenderingContext2D {
  const { context } = recorder()
  const known = context as unknown as Record<string, unknown>
  Object.assign(known, { canvas, globalAlpha: 1, globalCompositeOperation: 'source-over', lineWidth: 1, fillStyle: '#000000', strokeStyle: '#000000' })
  return new Proxy(known, {
    get: (object, key: string) => {
      if (key === 'getImageData') return (_x: number, _y: number, width: number, height: number) => new ImageData(width, height)
      if (key === 'createImageData') return (width: number, height: number) => new ImageData(width, height)
      if (key === 'createPattern') return () => { log.push([key]); return { setTransform: () => {} } }
      if (key.endsWith('Gradient')) return (...args: unknown[]) => { log.push([key, ...args]); return { addColorStop: () => {} } }
      const value = object[key]
      if (key === 'measureText' || key === 'getTransform' || (value !== undefined && typeof value !== 'function')) return value
      return (...args: unknown[]) => { log.push([key, ...args]) }
    },
    set: (object, key: string, value: unknown) => { object[key] = value; log.push(['set', key, value]); return true }
  }) as unknown as CanvasRenderingContext2D
}

beforeEach(() => {
  log = []
  vi.stubGlobal('Path2D', Trace)
  vi.stubGlobal('DOMMatrix', Matrix)
  vi.stubGlobal('ImageData', class ImageData {
    readonly data: Uint8ClampedArray
    readonly width: number
    readonly height: number
    constructor(first: number | Uint8ClampedArray, second: number, third?: number) {
      this.data = typeof first === 'number' ? new Uint8ClampedArray(first * second * 4) : first
      this.width = typeof first === 'number' ? first : second
      this.height = third ?? second
    }
  })
  vi.stubGlobal('OffscreenCanvas', class OffscreenCanvas {
    private context: unknown
    constructor(readonly width: number, readonly height: number) {}
    getContext(): unknown { this.context ??= shared(this); return this.context }
    transferToImageBitmap(): FakeBitmap { return new FakeBitmap(this.width, this.height) }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const text = (seed: number, length: number) => btoa(String.fromCharCode(...Array.from({ length }, (_, index) => Math.round(127.5 + 127.5 * Math.sin(index * 0.37 + seed)))))
const heard = (seed: number): SourceSound => ({
  bands: { rate: 30, count: 12, data: text(seed, 3600) },
  wave: { rate: 200, data: text(seed + 1, 2400) },
  levels: { rate: 10, count: 48, data: text(seed + 2, 5760) },
  pan: { rate: 10, count: 48, data: text(seed + 3, 5760) },
  stereo: { rate: 200, left: text(seed + 4, 2400), right: text(seed + 5, 2400) },
  hits: [[1, 0, 1], [2, 1, 0.5], [7, 2, 0.8]],
  tones: [[1, 2, 50 + seed], [4, 8, 47 + seed]]
})
const BACKDROP: SlotBackdrop = { rate: 2, dark: { veil: [0.3, 0.5], ink: ['#ff0000', '#0000ff'] }, light: { veil: [0.25, 0.25] } }
const DATA: VisualizerScene = {
  notes: SONG.notes.slice(0, 30).map(({ start, end, midi }) => [start, end, midi]),
  levels: [...SONG.levels], level_rate: SONG.levelRate, shade: [[0, 'dark'], [7, 'light']],
  boxes: { square: [641, 7, 1003, 355], wide: [40, 598, 1237, 708], second: [13, 11, 302, 300], third: [310, 11, 599, 300], fourth: [13, 310, 302, 590], fifth: [310, 310, 599, 590], sixth: [1010, 7, 1270, 280] },
  sound: { beats: { at: [0, 0.5, 1, 1.5, 2, 2.5], first_bar: 1 }, vocals: heard(1), mr: heard(2), both: heard(3) },
  words: [[1, 2, '작은 ', 0], [2, 3, '불빛', 0]],
  backdrops: { square: BACKDROP, second: BACKDROP }
}
const TRACKERS: TrackerScreen = { backed: ['square', 'second'], colors: { square: 'auto', second: 'red' }, time: () => 0.75 }
interface Choice { style?: VisualizerStyle; dots?: boolean; data?: VisualizerScene }
const scenesOf = (views: Views, { style = 'smooth', dots, data = DATA }: Choice = {}) => slotScenes(data, views, { songId: 'song', semitones: 2, style, dots, trackers: TRACKERS })

function drawing() {
  const answers: { answer: SlotAnswer; transfer: Transferable[] }[] = []
  const worker = new SlotDrawing({ fonts: { add: () => document.fonts }, answer: (answer, transfer) => { answers.push({ answer, transfer }) } })
  return { answers, send: async (message: SlotMessage) => { await worker.receive(structuredClone(message)) } }
}

async function byWorker(scene: SlotScene, moments: readonly number[], scale: number): Promise<{ calls: unknown[][]; x: number; y: number }> {
  const { answers, send } = drawing()
  await send({ type: 'scene', version: 1, scene })
  await send({ type: 'look', version: 2, look: { opacity: 70, style: scene.style, outlinesOff: ['second'] } })
  const calls: unknown[][] = []
  for (const moment of moments) {
    log = []
    await send({ type: 'paint', paint: { moment, scale, seconds: 0.75 } })
    calls.push(noted(log.slice(3)))
  }
  const { answer } = answers[0]
  if (answer.type !== 'picture' || !answer.picture) throw new Error(JSON.stringify(answer))
  expect(log.slice(0, 3)).toEqual([['setTransform', 1, 0, 0, 1, 0, 0], ['clearRect', 0, 0, answer.picture.image.width, answer.picture.image.height], ['setTransform', scale, 0, 0, scale, -answer.picture.x, -answer.picture.y]])
  return { calls, x: answer.picture.x, y: answer.picture.y }
}

function byMain(views: Views, slot: SlotScene['slot'], moments: readonly number[], scale: number, { style = 'smooth', dots }: Choice): unknown[][] {
  const painters = livePainters(DATA, views.square, views.wide, 2, style, { ...views.split, dots, tints: trackerTints(DATA, TRACKERS) }).filter(({ box }) => box === DATA.boxes[slot])
  const context = shared()
  const look = lookOf(DATA, 70, style, ['second'])
  return moments.map((moment) => {
    log = []
    paintFrame(context, painters, look, moment, scale, (width, height) => {
      const image = new OffscreenCanvas(width, height)
      return { image, context: image.getContext('2d')! }
    })
    return noted(log)
  })
}

const MOMENTS = [0, 2.6, 6.9, 7.31, 60]
const LOOKS = [{ style: 'smooth' }, { style: 'dots' }, { style: 'rpg', dots: false }, { style: 'synth' }, { style: 'dither' }, { style: 'dither', dots: false }, { style: 'akira' }, { style: 'jelly' }, { style: 'riso' }] as const
const SOURCES: readonly SoundSource[] = ['both', 'vocals', 'mr']

describe('칸 하나를 Worker에서 그리기', () => {
  it.each(SQUARE_VIEWS.filter((view) => view !== 'off'))('%s: 메인에서 모든 칸을 함께 그리던 것과 같은 호출을 낸다', async (view: SquareView) => {
    for (const [index, look] of LOOKS.entries()) {
      const views: Views = { square: 'ring', wide: 'bars', split: { second: view, third: 'spectrum', sources: { second: SOURCES[index % SOURCES.length], third: 'mr' } } }
      const scene = scenesOf(views, look).find(({ slot }) => slot === 'second')!
      await byWorker(scene, MOMENTS, 1.37)
      const { calls } = await byWorker(scene, MOMENTS, 1.37)
      expect(calls).toEqual(byMain(views, 'second', MOMENTS, 1.37, look))
      expect(calls.flat().length).toBeGreaterThan(0)
    }
  })

  it.each(WIDE_VIEWS.filter((view) => view !== 'off'))('%s: 긴 칸도 같은 호출을 낸다', async (wide: WideView) => {
    for (const look of LOOKS) {
      const views: Views = { square: 'radar', wide }
      const scene = scenesOf(views, look).find(({ slot }) => slot === 'wide')!
      await byWorker(scene, MOMENTS, 0.83)
      const { calls } = await byWorker(scene, MOMENTS, 0.83)
      expect(calls).toEqual(byMain(views, 'wide', MOMENTS, 0.83, look))
    }
  })

  it('그림 영역은 칸에 여유를 둔 정수 픽셀이다', () => {
    for (const scale of [0.37, 0.5, 1, 1.5, 2.13]) {
      const { x, y, width, height } = pictureArea([13, 11, 302, 300], scale)
      expect([x, y, width, height].every(Number.isInteger)).toBe(true)
      expect([x <= 11 * scale, y <= 9 * scale, x + width >= 304 * scale, y + height >= 302 * scale]).toEqual([true, true, true, true])
    }
  })

  it('그림을 넘기고 그 그림의 자료 번호를 함께 답한다', async () => {
    const { answers, send } = drawing()
    await send({ type: 'scene', version: 4, scene: scenesOf({ square: 'radar', wide: 'off' })[0] })
    await send({ type: 'look', version: 5, look: { opacity: 60, style: 'smooth' } })
    await send({ type: 'paint', paint: { moment: 3, scale: 1, seconds: 0 } })
    const { answer, transfer } = answers[0]
    expect(answer).toMatchObject({ type: 'picture', version: 5, picture: { x: 639, y: 5, scale: 1 } })
    expect(transfer).toEqual([answer.type === 'picture' && answer.picture?.image])
  })

  it('음표가 없으면 빈 그림으로 답한다', async () => {
    const { answers, send } = drawing()
    await send({ type: 'scene', version: 1, scene: scenesOf({ square: 'radar', wide: 'off' }, { data: { ...DATA, notes: [] } })[0] })
    await send({ type: 'look', version: 2, look: { opacity: 60, style: 'smooth' } })
    await send({ type: 'paint', paint: { moment: 3, scale: 1, seconds: 0 } })
    expect(answers).toEqual([{ answer: { type: 'picture', version: 2, picture: null }, transfer: [] }])
  })

  it('그리다 던진 오류를 답으로 돌려주고, 다음 요청은 새 그림판에 그린다', async () => {
    const { answers, send } = drawing()
    const real = OffscreenCanvas
    vi.stubGlobal('OffscreenCanvas', class { getContext() { return null } })
    await send({ type: 'scene', version: 1, scene: scenesOf({ square: 'radar', wide: 'off' })[0] })
    await send({ type: 'look', version: 2, look: { opacity: 60, style: 'smooth' } })
    await send({ type: 'paint', paint: { moment: 3, scale: 1, seconds: 0 } })
    vi.stubGlobal('OffscreenCanvas', real)
    await send({ type: 'paint', paint: { moment: 4, scale: 1, seconds: 0 } })
    expect(answers.map(({ answer }) => answer.type)).toEqual(['failed', 'picture'])
  })

  it.each([true, false])('글꼴을 등록한 뒤에 첫 그림을 그리고, 등록하지 못해도 그린다 (성공 %s)', async (works) => {
    let finish: () => void = () => {}
    vi.stubGlobal('FontFace', class { load() { return new Promise((resolve, reject) => { finish = () => { if (works) resolve(this); else reject(new Error('글꼴')) } }) } })
    const added = vi.fn()
    const answers: SlotAnswer[] = []
    const worker = new SlotDrawing({ fonts: { add: added }, answer: (answer) => { answers.push(answer) } })
    void worker.receive({ type: 'fonts', version: 1, fonts: [{ weight: '400', bytes: new Uint8Array(1) }] })
    void worker.receive({ type: 'scene', version: 2, scene: scenesOf({ square: 'radar', wide: 'off' })[0] })
    void worker.receive({ type: 'look', version: 3, look: { opacity: 60, style: 'smooth' } })
    const painted = worker.receive({ type: 'paint', paint: { moment: 3, scale: 1, seconds: 0 } })
    await Promise.resolve()
    expect(answers).toEqual([])
    finish(); await painted
    expect(added).toHaveBeenCalledTimes(works ? 1 : 0)
    expect(answers.map(({ type }) => type)).toEqual(['picture'])
  })
})

describe('칸마다 보내는 자료', () => {
  it('켜 둔 칸만 그리는 순서대로 만들고, 다른 칸의 그림은 모두 끈다', () => {
    const views: Views = { square: 'radar', wide: 'bars', split: { second: 'wave', third: 'off', fourth: 'ring', fifth: 'ridge', sixth: 'keys' } }
    const scenes = scenesOf(views)
    expect(scenes.map(({ slot }) => slot)).toEqual(['square', 'wide', 'second', 'fourth', 'fifth', 'sixth'])
    expect(scenes.map(({ slot, data }) => data.boxes[slot])).toEqual(livePainters(DATA, views.square, views.wide, 0, 'smooth', views.split).map(({ box }) => box))
    for (const { views: only, data, semitones, style } of scenes) expect(livePainters(data, only.square, only.wide, semitones, style, only.split)).toHaveLength(1)
  })

  it('그 칸이 쓰는 소리와 박자, 반주 음만 담는다', () => {
    const soundOf = (view: SquareView, source: SoundSource) => scenesOf({ square: view, wide: 'off', split: { sources: { square: source } } })[0].data.sound
    const { beats, vocals, mr, both } = DATA.sound!
    expect(soundOf('spectrum', 'vocals')).toEqual({ beats, vocals })
    expect(soundOf('spectrum', 'mr')).toEqual({ beats, mr })
    expect(soundOf('spectrum', 'both')).toEqual({ beats, both, mr: { tones: mr!.tones } })
    expect(soundOf('radar', 'both')).toEqual({ beats })
    expect(scenesOf({ square: 'off', wide: 'rhythm' })[0].data.sound).toEqual({ beats })
  })

  it('트래커의 배경과 색도 그 칸 것만 담는다', () => {
    const [square, third] = scenesOf({ square: 'tracker', wide: 'off', split: { third: 'tracker' } })
    expect([square.data.backdrops, square.tracker]).toEqual([{ square: BACKDROP }, { backed: ['square'], colors: { square: 'auto' } }])
    expect([third.data.backdrops, third.tracker]).toEqual([undefined, { backed: [], colors: {} }])
  })

  it('곡·그림·소리·자리·레이아웃이 바뀔 때만 다른 칸으로 친다', () => {
    const keyOf = (patch: Partial<VisualizerScene> = {}, view: SquareView = 'wave', source: SoundSource = 'both', songId = 'song', semitones = 0) =>
      slotScenes({ ...DATA, ...patch }, { square: view, wide: 'off', split: { sources: { square: source } } }, { songId, semitones, style: 'smooth' })[0].key
    const key = keyOf()
    expect([keyOf({ notes: [] }), keyOf({}, 'wave', 'both', 'song', 3)]).toEqual([key, key])
    const moved = [keyOf({}, 'ring'), keyOf({}, 'wave', 'mr'), keyOf({}, 'wave', 'both', 'other'), keyOf({ boxes: { ...DATA.boxes, square: [0, 0, 9, 9] } }), keyOf({ layout: { name: 'tall', canvas: CANVAS, panels_stay: true } })]
    expect(new Set([key, ...moved]).size).toBe(6)
  })
})
