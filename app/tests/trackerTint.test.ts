import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BackdropPaint, LayerBox, SlotBackdrop, TrackerColors, VisualizerFrameSpec, VisualizerStyle } from '@/lib/api'
import { THEME_COLORS, tinted, type Tint } from '@/features/editor/live/art/artPainter'
import { drawBatch, frameDrawing } from '@/features/editor/live/exportFrames'
import { slotPainters } from '@/features/editor/live/live'
import type { Look } from '@/features/editor/live/look'
import { backdropAt, trackerTints } from '@/features/editor/live/trackerTint'
import { keptColors, SWATCHES, SWATCH_NAMES } from '@/features/editor/trackerColors'
import { LOOK, SONG, recorder, type Call } from './fixtures/liveCalls'
import trackerBackdrops from './fixtures/trackerBackdrops.json'

const BOX: LayerBox = [40, 100, 330, 390]
const BACKDROP: SlotBackdrop = {
  rate: 2,
  dark: { veil: [0.3, 0.5], ink: ['#ff0000', '#0000ff'], strike: ['#00ff00', '#ffffff'] },
  light: { veil: [0.25, 0.25] }
}
let sheets: Call[][] = []
let made = 0

beforeEach(() => {
  sheets = []; made = 0
  vi.stubGlobal('ImageData', class { readonly data: Uint8ClampedArray; constructor(readonly width: number, readonly height: number) { this.data = new Uint8ClampedArray(width * height * 4) } })
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) { made += 1 }
    getContext() {
      const { context, calls } = recorder()
      sheets.push(calls)
      const known = context as unknown as Record<string, unknown>
      return new Proxy(known, {
        get: (object, key: string) => key === 'getImageData' ? (_x: number, _y: number, width: number, height: number) => new ImageData(width, height) : object[key] ?? ((...args: unknown[]) => { calls.push([key, ...args]) })
      })
    }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

function drawn(tint?: () => Tint, { look = LOOK, style = 'smooth', dots = false, moments = [3] }: { look?: Look; style?: VisualizerStyle; dots?: boolean; moments?: number[] } = {}) {
  const [painter] = slotPainters(SONG, 'tracker', 'off', { square: BOX, wide: BOX }, style, { dots, tints: tint && { square: tint } })
  const target = recorder()
  for (const moment of moments) painter.cover?.(target.context, look, moment, 1)
  return { sheet: sheets.flat(), target: target.calls }
}

it('색도 배경도 없는 트래커는 전과 똑같이 그린다', () => {
  const plain = drawn()
  sheets = []
  expect(drawn(() => ({}))).toEqual(plain)
  expect(trackerTints({}, { backed: [], colors: {}, time: () => 0 })).toEqual({})
})

it.each([false, true])('배경이 있으면 바탕을 비우고 그린 뒤 그 밑에 옅게만 깔고 칸 전체를 그대로 얹는다 (도트 %s)', (dots) => {
  const { sheet } = drawn(() => ({ veil: 0.4 }), { dots })
  const names = sheet.map(([name]) => name)
  const cleared = names.indexOf('clearRect')
  expect(cleared).toBeGreaterThanOrEqual(0)
  expect(sheet.filter(([name, key]) => name === 'set' && String(key).startsWith('global'))).toEqual([['set', 'globalCompositeOperation', 'destination-over'], ['set', 'globalAlpha', 0.4]])
  expect(names.slice(sheet.findIndex(([, , value]) => value === 0.4)).filter((name) => name === 'fillRect')).toHaveLength(1)
  sheets = []
  expect(drawn(undefined, { dots }).sheet.map(([name]) => name)).not.toContain('clearRect')
})

it('색이 바뀌어도 그리는 판은 다시 만들지 않는다', () => {
  let index = 0
  drawn(() => ({ veil: 0.3, ink: SWATCHES[SWATCH_NAMES[(index += 1) % SWATCH_NAMES.length]].dark }), { moments: [1, 2, 3, 4] })
  expect(made).toBe(1)
})

it('고른 색은 선과 이름에 쓰고, 번쩍이는 상자는 그와 다른 색으로 그린다', () => {
  for (const { dark } of Object.values(THEME_COLORS)) {
    expect(tinted(dark, {})).toBe(dark)
    const picked = tinted(dark, { ink: '#ff9d94' })
    expect([picked.ink, new Set(picked.hues)]).toEqual(['#ff9d94', new Set([dark.ink])])
    const ground = dark.overPicture?.ground ?? dark.ground
    expect([picked.ground, tinted(dark, { veil: 0.3, ink: '#ff9d94' }).ground, tinted(dark, { veil: 0.3 }).ground]).toEqual([dark.ground, ground, ground])
    expect(new Set(tinted(dark, { ink: '#ff9d94', strike: '#00ffff' }).hues)).toEqual(new Set(['#00ffff']))
  }
})

it('영상의 재생 위치를 따라 이웃한 색을 잇고, 끝에서는 처음 색으로 이어진다', () => {
  const at = (seconds: number) => backdropAt(BACKDROP.dark, 2, seconds)
  expect(at(0)).toEqual({ veil: 0.3, ink: '#ff0000', strike: '#00ff00' })
  expect(at(0.25)).toEqual({ veil: 0.4, ink: '#800080', strike: '#80ff80' })
  expect(at(0.5).ink).toBe('#0000ff')
  expect(at(0.75).ink).toBe('#800080')
  expect(at(1).ink).toBe('#ff0000')
  expect(at(9).ink).toBe('#ff0000')
  expect(backdropAt({ veil: [0.3], ink: ['#123456'] }, 2, 7)).toEqual({ veil: 0.3, ink: '#123456' })
})

const SHAPES = trackerBackdrops.map(({ seconds, backdrop: { rate, dark } }) => ({ seconds, rate, dark, count: dark.veil.length }))

function steps(paint: BackdropPaint, rate: number, seconds: number): number[] {
  const frames = Array.from({ length: Math.round(seconds * 60) }, (_, index) => backdropAt(paint, rate, index / 60))
  const parts = ({ veil = 0, ink = '#000000', strike = '#000000' }: Tint) => [veil * 255, ...[1, 3, 5].flatMap((at) => [ink, strike].map((color) => parseInt(color.slice(at, at + 2), 16)))]
  return frames.map((frame, index) => {
    const next = parts(frames[(index + 1) % frames.length])
    return Math.max(...parts(frame).map((value, at) => Math.abs(value - next[at])))
  })
}

it.each(SHAPES)('$seconds초 영상이 되풀이되는 순간의 색 변화가 다른 곳보다 크지 않다', ({ seconds, rate, dark, count }) => {
  const measured = steps(dark, rate, seconds)
  expect(measured.at(-1)).toBeLessThanOrEqual(Math.max(...measured.slice(0, -1)) + 1)
  const apart = { veil: Array.from({ length: count }, (_, index) => index % 2 ? 0.6 : 0.2), ink: Array.from({ length: count }, (_, index) => index === count - 1 ? '#ff0000' : '#0000ff') }
  const strong = steps(apart, rate, seconds)
  expect(strong.at(-1)).toBeGreaterThan(1)
  expect(strong.at(-1)).toBeLessThanOrEqual(Math.max(...strong.slice(0, -1)) + 1)
})

it('칸마다 고른 색을 쓰고, 자동은 배경에서 잰 색을 쓰며, 잰 값이 없으면 테마 색으로 그린다', () => {
  const colors: TrackerColors = { square: 'auto', second: 'blue', third: 'auto', fourth: 'pink', fifth: 'auto' }
  const tints = trackerTints({ backdrops: { square: BACKDROP, second: BACKDROP, third: BACKDROP } }, { backed: ['square', 'second', 'fifth', 'sixth'], colors, time: (slot) => slot === 'square' ? 0.5 : 0 })
  expect(tints.square!('dark')).toEqual({ veil: 0.5, ink: '#0000ff', strike: '#ffffff' })
  expect(tints.square!('light')).toEqual({ veil: 0.25 })
  expect(tints.second!('dark')).toEqual({ veil: 0.3, ink: SWATCHES.blue.dark })
  expect(tints.second!('light')).toEqual({ veil: 0.25, ink: SWATCHES.blue.light })
  expect(tints.third!('dark')).toEqual({})
  expect(tints.fourth!('light')).toEqual({ ink: SWATCHES.pink.light })
  expect([tints.fifth!('dark'), tints.sixth!('light')]).toEqual([{ veil: 0.28 }, { veil: 0.25 }])
})

const channel = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
const light = (color: string) => [1, 3, 5].reduce((sum, at, index) => sum + channel(parseInt(color.slice(at, at + 2), 16) / 255) * [0.2126, 0.7152, 0.0722][index], 0)
const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05)

it('견본은 어느 테마에서도 이름 글자(바탕 색)와 넉넉히 구분된다', () => {
  for (const tones of Object.values(THEME_COLORS)) for (const tone of ['dark', 'light'] as const) for (const name of SWATCH_NAMES) expect(contrast(SWATCHES[name][tone], tones[tone].ground), `${name} ${tone}`).toBeGreaterThan(4.5)
})

it('트래커를 고른 칸의 색만 칸 순서대로 저장한다', () => {
  expect(keptColors({ third: 'auto', square: 'red', fourth: 'pink' }, (slot) => slot !== 'fourth')).toEqual({ tracker_colors: { square: 'red', third: 'auto' } })
  expect(JSON.stringify(keptColors({ third: 'auto', square: 'red' }, () => true))).toBe('{"tracker_colors":{"square":"red","third":"auto"}}')
  expect(keptColors({ third: 'auto' }, () => false)).toEqual({})
})

const SPEC: VisualizerFrameSpec = {
  id: 'r1', notes: [[0.1, 200, 60]], levels: [0.5], level_rate: 20, shade: [[0, 'dark']], boxes: { square: BOX, wide: BOX },
  square_view: 'tracker', wide_view: 'off', square_source: 'both', second_source: 'both', third_source: 'both', fourth_source: 'both', fifth_source: 'both',
  style: 'smooth', dots: false, opacity: 60, outlines_off: ['square'], factor: 1, frames: 9000, fps: 30, batch: 10,
  layer: { box: BOX, width: 290, height: 290, frame: [1, 1], tiles: [{ x: 0, y: 0, width: 1, height: 1, to_x: 0, to_y: 0 }] }
}

function veils(changes: Partial<VisualizerFrameSpec>, seq: number): number[] {
  sheets = []
  const { context } = recorder()
  Object.assign(context, { getImageData: () => ({ data: new Uint8ClampedArray(4) }) })
  const spec = { ...SPEC, ...changes }
  drawBatch(spec, { context: context as Parameters<typeof drawBatch>[1]['context'], layer: () => null }, frameDrawing(spec), seq)
  return sheets.flat().flatMap(([name, key, value]) => name === 'set' && key === 'globalAlpha' ? [Number(value)] : [])
}

it('내보낼 때는 프레임마다 그 시각에 되풀이된 영상의 자리에서 색과 누르는 정도를 고른다', () => {
  const loop = 1.0333333
  for (const seq of [0, 3, 400, 899]) {
    const wanted = Array.from({ length: 10 }, (_, index) => backdropAt(BACKDROP.dark, BACKDROP.rate, ((seq * 10 + index) / 30) % loop).veil)
    const seen = veils({ backdrops: { square: BACKDROP }, backdrop_loops: { square: loop } }, seq)
    expect(seen).toEqual(wanted)
    expect(new Set(seen).size).toBeGreaterThan(3)
  }
  expect(new Set(veils({ backdrops: { square: { ...BACKDROP, dark: { veil: [0.35] } } }, backdrop_loops: { square: 0 } }, 7))).toEqual(new Set([0.35]))
  expect(new Set(veils({ backdrop_loops: { square: loop } }, 7))).toEqual(new Set([0.28]))
  expect(veils({}, 7)).toEqual([])
})

it('내보낼 때도 배경 없이 고른 색으로 그린다', () => {
  const colors = (tracker_colors?: TrackerColors) => { veils({ tracker_colors }, 0); return JSON.stringify(sheets) }
  const [plain, picked] = [colors(), colors({ square: 'blue' })]
  const rgb = [1, 3, 5].map((at) => parseInt(SWATCHES.blue.dark.slice(at, at + 2), 16)).join(',')
  expect(plain).not.toContain(rgb)
  expect(picked).toContain(rgb)
  expect(colors({ square: 'auto' })).toBe(plain)
})
