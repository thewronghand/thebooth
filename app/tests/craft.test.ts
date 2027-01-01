import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LayerBox, SquareView, VisualizerStyle, WideView } from '@/lib/api'
import { THEME_COLORS, tinted } from '@/features/editor/live/art/artPainter'
import { PIECES, type ArtView } from '@/features/editor/live/art/catalog'
import { craftCanvas, paletteInks } from '@/features/editor/live/craft/craft'
import { Crafted } from '@/features/editor/live/craft/crafted'
import type { Native } from '@/features/editor/live/craft/craftCanvas'
import { DitherCanvas } from '@/features/editor/live/craft/ditherCanvas'
import { DitherScreen } from '@/features/editor/live/craft/ditherScreen'
import { DotCanvas } from '@/features/editor/live/dotCanvas'
import { Dots } from '@/features/editor/live/dots'
import { css } from '@/features/editor/live/craft/ink'
import { slotPainters } from '@/features/editor/live/live'
import type { Look } from '@/features/editor/live/look'
import type { Scene } from '@/features/editor/live/scene'
import type { CraftStyle } from '@/features/editor/visualizer'
import { LOOK, SONG, recorder, type Call } from './fixtures/liveCalls'

const CRAFTS: readonly CraftStyle[] = ['synth', 'dither', 'akira', 'jelly', 'riso']
const SMOOTH_CRAFTS = CRAFTS.filter((style) => style !== 'dither')
const LIVE_SQUARES = ['radar', 'graph', 'trail', 'ring', 'spectrum', 'ridge', 'wave'] as const
const LIVE_WIDES = ['bars', 'heat', 'rhythm'] as const
const ART = Object.keys(PIECES) as ArtView[]
const LENS: ArtView = 'tumbler'
const SECONDS = 24
const BOX: LayerBox = [40, 100, 330, 390]
const GRID = { width: 100, height: 100, unit: 1, device: 2 }

const wavy = (length: number, step: number) => Uint8Array.from({ length }, (_, index) => Math.round(127.5 + 127.5 * Math.sin(index * step)))
const SCENE: Scene = {
  ...SONG,
  notes: SONG.notes.filter(({ end }) => end < SECONDS),
  words: [[2, 3, '작은 ', 0], [3, 4, '불빛', 0], [6, 9, '하나', 1]],
  sound: {
    levels: { rate: 30, count: 48, values: wavy(SECONDS * 30 * 48, 0.37) },
    pan: { count: 48, values: wavy(SECONDS * 30 * 48, 0.11) },
    stereo: { rate: 2500, left: wavy(SECONDS * 2500, 0.2), right: wavy(SECONDS * 2500, 0.23) },
    hits: Array.from({ length: SECONDS * 4 }, (_, index) => [index / 4, index % 3, 0.4 + index % 4 * 0.2]),
    tones: Array.from({ length: SECONDS * 3 }, (_, index) => [index / 3, index / 3 + 0.5, 40 + (index * 7) % 45]),
    beats: { at: Array.from({ length: SECONDS * 2 }, (_, index) => index / 2), firstBar: 1 }
  }
}

class Trace {
  readonly moves: unknown[][] = []
  addPath(path: Trace, by: Matrix) { this.moves.push(['addPath', path, by]) }
}
for (const name of ['moveTo', 'lineTo', 'quadraticCurveTo', 'closePath', 'arc', 'ellipse', 'rect', 'roundRect']) {
  Object.defineProperty(Trace.prototype, name, { value(this: Trace, ...args: unknown[]) { this.moves.push([name, ...args]) } })
}

class Matrix {
  constructor(readonly a = 1, readonly b = 0, readonly c = 0, readonly d = 1, readonly e = 0, readonly f = 0) {}
  get isIdentity() { return this.a === 1 && this.b === 0 && this.c === 0 && this.d === 1 && this.e === 0 && this.f === 0 }
  multiply(by: Matrix) { const { a, b, c, d, e, f } = this; return new Matrix(a * by.a + c * by.b, b * by.a + d * by.b, a * by.c + c * by.d, b * by.c + d * by.d, a * by.e + c * by.f + e, b * by.e + d * by.f + f) }
  translate(x: number, y: number) { return this.multiply(new Matrix(1, 0, 0, 1, x, y)) }
  scale(x: number, y: number) { return this.multiply(new Matrix(x, 0, 0, y)) }
  rotate(degrees: number) { const turn = degrees * Math.PI / 180; return this.multiply(new Matrix(Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn))) }
  inverse() { const { a, b, c, d, e, f } = this; const size = a * d - b * c; return new Matrix(d / size, -b / size, -c / size, a / size, (c * f - d * e) / size, (b * e - a * f) / size) }
  translateSelf(x: number, y: number) { return this.translate(x, y) }
  scaleSelf(x: number, y: number) { return this.scale(x, y) }
  rotateSelf(degrees: number) { return this.rotate(degrees) }
}

class Picture {
  readonly data: Uint8ClampedArray
  constructor(first: number | Uint8ClampedArray, second: number, third = second) {
    this.width = typeof first === 'number' ? first : second
    this.height = third
    this.data = typeof first === 'number' ? new Uint8ClampedArray(first * second * 4) : first
  }
  readonly width: number
  readonly height: number
}

let sheets: { calls: Call[]; readable: boolean; width: number }[] = []
const EXTRA = ['closePath', 'ellipse', 'rotate', 'scale', 'setLineDash', 'transform', 'putImageData']

function sheetContext(calls: Call[], context: object, canvas = { width: 100, height: 100 }): Native {
  const note = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]) }
  const gradient = (...args: unknown[]) => { calls.push(['gradient', ...args]); return { addColorStop: note('stop') } }
  const extra: Record<string, unknown> = {
    canvas,
    ...Object.fromEntries(EXTRA.map((name) => [name, note(name)])),
    createLinearGradient: gradient, createRadialGradient: gradient,
    createPattern: () => { calls.push(['createPattern']); return { setTransform: () => undefined } },
    createImageData: (width: number, height: number) => new Picture(width, height),
    getImageData: (_x: number, _y: number, width: number, height: number) => { calls.push(['getImageData']); return new Picture(width, height) }
  }
  return new Proxy(context, { get: (object, key) => extra[String(key)] ?? Reflect.get(object, key) }) as unknown as Native
}

beforeEach(() => {
  sheets = []
  vi.stubGlobal('Path2D', Trace)
  vi.stubGlobal('DOMMatrix', Matrix)
  vi.stubGlobal('ImageData', Picture)
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    private made: Native | null = null
    getContext(_: string, options?: CanvasRenderingContext2DSettings) {
      if (this.made) return this.made
      const { context, calls } = recorder()
      context.globalAlpha = 1
      calls.length = 0
      sheets.push({ calls, readable: options?.willReadFrequently ?? false, width: this.width })
      this.made = sheetContext(calls, context, this)
      return this.made
    }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const painterOf = (style: VisualizerStyle, square: SquareView, wide: WideView = 'off', dots?: boolean) => slotPainters(SCENE, square, wide, { square: BOX, wide: BOX }, style, { dots })[0]
const madeBy = (style: VisualizerStyle, dots?: boolean) => [
  ...[...LIVE_SQUARES, ...ART].map((view) => [view, painterOf(style, view, 'off', dots)] as const),
  ...LIVE_WIDES.map((view) => [view, painterOf(style, 'off', view, dots)] as const)
]
const flat = (args: readonly unknown[]): unknown[] => args.flatMap((value) => value instanceof Trace ? value.moves.flatMap(flat) : Array.isArray(value) ? flat(value) : [value])

function bench(style: CraftStyle): { calls: Call[]; canvas: ReturnType<typeof craftCanvas> } {
  const { context, calls } = recorder()
  return { calls, canvas: craftCanvas(sheetContext(calls, context), style, paletteInks(style, 'dark'), GRID) }
}

describe('테마마다 다른 그림체', () => {
  it.each(CRAFTS)('%s: 모든 비주얼라이저를 도트와 상관없이 셀 수 있는 값으로 그린다', (style) => {
    for (const dots of [false, true]) {
      for (const [view, painter] of madeBy(style, dots)) {
        sheets = []
        for (const moment of [0, 7.31, 23.9]) painter.cover?.(recorder().context, LOOK, moment, 2)
        const numbers = sheets.flatMap(({ calls }) => flat(calls)).filter((value) => typeof value === 'number')
        expect(numbers.every(Number.isFinite), `${view} ${String(dots)}`).toBe(true)
        expect(sheets.some(({ calls }) => calls.length > 0) || painter instanceof Dots, view).toBe(true)
      }
    }
  })

  it.each(CRAFTS)('%s: 도트를 끄면 그림판을 되읽지 않는다', (style) => {
    for (const [view, painter] of madeBy(style, false)) {
      if (view === LENS) continue
      sheets = []
      painter.cover?.(recorder().context, LOOK, 7.31, 2)
      expect(sheets.filter(({ calls, readable }) => readable || calls.some(([name]) => name === 'getImageData')), view).toEqual([])
    }
  })

  it('디더 도트는 모든 그림을 되읽기용 그림판에서만 되읽는다', () => {
    for (const view of ART) {
      if (view === LENS) continue
      const painter = painterOf('dither', view)
      sheets = []
      painter.cover?.(recorder().context, LOOK, 7.31, 2)
      const reads = sheets.filter(({ calls }) => calls.some(([name]) => name === 'getImageData'))
      expect(reads.length, view).toBeGreaterThan(0)
      expect(reads.every(({ readable }) => readable), view).toBe(true)
    }
  })

  it.each(CRAFTS)('%s: 같은 장면을 다시 그릴 때 그림판과 무늬를 새로 만들지 않는다', (style) => {
    for (const [view, painter] of madeBy(style)) {
      if (view === LENS) continue
      painter.cover?.(recorder().context, LOOK, 7.31, 2)
      const made = sheets.length
      for (const { calls } of sheets) calls.length = 0
      painter.cover?.(recorder().context, LOOK, 7.31, 2)
      expect(sheets.length, view).toBe(made)
      expect(sheets.flatMap(({ calls }) => calls).filter(([name]) => name === 'createPattern'), view).toEqual([])
    }
  })

  it.each(CRAFTS.flatMap((style) => [false, true].map((dots) => [style, dots] as const)))('%s(도트 %s): 밝기와 자동 색이 바뀌며 흐르는 동안 그림판과 무늬를 새로 만들지 않는다', (style, dots) => {
    const shade: Look['shade'] = [[0, 'dark'], [10, 'light']]
    const color = (moment: number, turn: number) => `#${[0, 1, 2].map((part) => Math.round(150 + 90 * Math.sin(moment * 5 + part + turn)).toString(16)).join('')}`
    let now = 0
    const auto = () => ({ veil: 0.4 + 0.1 * Math.sin(now), ink: color(now, 0), strike: color(now, 2) })
    const tracker = slotPainters(SCENE, 'tracker', 'off', { square: BOX, wide: BOX }, style, { dots, tints: { square: auto } })[0]
    const made = () => sheets.length + sheets.flatMap(({ calls }) => calls).filter(([name]) => name === 'createPattern').length
    for (const [view, painter] of [...madeBy(style, dots), ['자동 색', tracker] as const]) {
      sheets = []
      const flow = (from: number, count: number) => { for (let frame = 0; frame < count; frame++) { now = from + frame / 15; painter.cover?.(recorder().context, { ...LOOK, shade }, now, 2) } }
      flow(9.9, 4)
      const before = made()
      flow(10.17, 12)
      expect(made() - before, view).toBe(0)
    }
  })

  it.each(CRAFTS.flatMap((style) => [false, true].map((dots) => [style, dots] as const)))('%s(도트 %s): 쓰던 그림판과 새 그림판이 같은 시각에 같은 그림을 그린다', (style, dots) => {
    const SKY = 2
    const shown = () => JSON.stringify(sheets.filter(({ calls, width }) => width !== SKY && calls.length > 0).map(({ calls }) => calls.filter(([name]) => name !== 'createPattern')))
    for (const view of [...ART, ...LIVE_SQUARES]) {
      const drawn = (earlier: readonly number[]) => {
        const painter = painterOf(style, view, 'off', dots)
        sheets = []
        for (const moment of earlier) painter.cover?.(recorder().context, LOOK, moment, 2)
        for (const { calls } of sheets) calls.length = 0
        painter.cover?.(recorder().context, LOOK, 7.31, 2)
        return shown()
      }
      if (view !== LENS) expect(drawn([2, 7]) === drawn([]), view).toBe(true)
    }
  })

  it('디더만 도트가 기본이고, 켜고 끄기는 고른 값을 따른다', () => {
    expect(painterOf('dither', 'radar')).toBeInstanceOf(Dots)
    expect(painterOf('dither', 'radar', 'off', false)).toBeInstanceOf(Crafted)
    for (const style of SMOOTH_CRAFTS) {
      expect(painterOf(style, 'radar')).toBeInstanceOf(Crafted)
      expect(painterOf(style, 'radar', 'off', true)).toBeInstanceOf(Dots)
    }
  })

  it('밝기가 바뀌는 동안에는 두 그림을 몫의 합이 1이 되게 더해 한 번에 얹고, 그 밖에는 하나만 그린다', () => {
    const painter = painterOf('riso', 'radar')
    const shade: Look['shade'] = [[0, 'dark'], [10, 'light']]
    const mixed = (moment: number) => {
      for (const { calls } of sheets) calls.length = 0
      const { context, calls } = recorder()
      painter.cover?.(context, { shade, opacity: 90 }, moment, 1)
      expect(calls.filter(([name]) => name === 'drawImage')).toHaveLength(1)
      const last = sheets.map((sheet) => sheet.calls).find((made) => made.some(([name]) => name === 'drawImage')) ?? []
      return last.slice(last.findIndex(([, , value]) => value === 'destination-in')).flatMap(([name, key, value]) => name === 'set' && (key === 'globalAlpha' || key === 'globalCompositeOperation') ? [value] : [])
    }
    expect(mixed(5)).toEqual([])
    const [keep, kept, add, added] = mixed(10.1)
    expect([keep, add]).toEqual(['destination-in', 'lighter'])
    expect(Number(kept) + Number(added)).toBeCloseTo(1)
    expect(mixed(15)).toEqual([])
  })

  it.each(CRAFTS)('%s: 옮겨 그린 도형은 자리를 도형에 옮기고 되돌린 자리에서 칠해, 무늬가 칸에 붙어 있다', (style) => {
    const { calls, canvas } = bench(style)
    canvas.translate(30, 12)
    canvas.fillStyle = 'rgba(255,255,255,0.5)'
    canvas.fillRect(0, 0, 40, 40)
    const back = calls.find(([name]) => name === 'transform')
    expect(back?.slice(5)).toEqual([-30, -12])
    const shape = calls.find(([name]) => name === 'fill')?.[1] as Trace
    const [[name, first, by]] = shape.moves
    expect(name === 'addPath' ? by : { e: first }).toMatchObject(name === 'addPath' ? { e: 30, f: 12 } : { e: expect.closeTo(30, -1) as number })
  })
})

describe('디더 도트', () => {
  const filled = (alpha: number) => {
    const canvas = new DotCanvas([0, 0, 32, 32])
    canvas.screened = true
    canvas.fillStyle = `rgba(200,180,255,${alpha})`
    canvas.fillRect(0, 0, 32, 32)
    return Array.from({ length: 256 }, (_, cell) => canvas.pixels[cell * 4 + 3])
  }

  it('면의 진하기는 섞은 색이 아니라 한 가지 색 점의 수로 나타낸다', () => {
    const counts = [0, 0.1, 0.25, 0.5, 0.75, 1].map((alpha) => {
      const cells = filled(alpha)
      expect(cells.every((cell) => cell === 0 || cell === 255)).toBe(true)
      return cells.filter((cell) => cell === 255).length
    })
    expect(counts).toEqual([0, 32, 64, 128, 192, 256])
  })

  it('글자와 가는 선은 점으로 흩지 않는다', () => {
    const canvas = new DotCanvas([0, 0, 32, 8])
    canvas.screened = true
    canvas.fillStyle = 'rgba(200,180,255,0.5)'
    canvas.fillRect(0, 0, 32, 2)
    expect(Array.from({ length: 16 }, (_, cell) => canvas.pixels[cell * 4 + 3]).every((alpha) => alpha > 0)).toBe(true)
  })
})

describe('디더 도트의 그림 판', () => {
  const COLORS = THEME_COLORS.dither.dark
  const SIDE = 24
  const filledWith = (paint: (column: number, row: number) => readonly [number, number, number, number]) => {
    const image = new Picture(SIDE, SIDE)
    for (let row = 0; row < SIDE; row++) for (let column = 0; column < SIDE; column++) image.data.set(paint(column, row), (row * SIDE + column) * 4)
    return image
  }
  const CLEAR = [0, 0, 0, 0] as const
  const printed = (area: Picture, faint: Picture | null = null, firm: Picture | null = null) => {
    new DitherScreen(COLORS).print(area as unknown as ImageData, { faint: faint?.data ?? null, firm: firm?.data ?? null }, 1)
    return (column: number, row: number) => `#${[0, 1, 2].map((part) => area.data[(row * SIDE + column) * 4 + part].toString(16).padStart(2, '0')).join('')}`
  }
  const shades = (at: (column: number, row: number) => string) => new Set(Array.from({ length: 64 }, (_, index) => at(8 + index % 8, 8 + Math.floor(index / 8))))
  const LINE = [179, 157, 230, 255] as const

  it('면은 두 색의 점무늬가 되고, 성긴 선은 끊기지 않는 한 가지 색이다', () => {
    expect(shades(printed(filledWith(() => [100, 88, 135, 255]))).size).toBe(2)
    const at = printed(filledWith(() => CLEAR), filledWith((_, row) => row === 12 ? LINE : CLEAR))
    expect(new Set(Array.from({ length: SIDE }, (_, column) => at(column, 12)))).toEqual(new Set(['#b39de6']))
  })

  it('빽빽하게 모인 선은 면처럼 점무늬로 나타내고, 진한 선은 모여 있어도 이어 그린다', () => {
    const packed = () => filledWith((_, row) => row % 4 === 3 ? CLEAR : LINE)
    const crowded = printed(filledWith(() => CLEAR), packed())
    expect(new Set(Array.from({ length: 8 }, (_, column) => crowded(column + 8, 12))).size).toBe(2)
    const firm = printed(filledWith(() => CLEAR), null, packed())
    expect(new Set(Array.from({ length: SIDE }, (_, column) => firm(column, 12)))).toEqual(new Set(['#b39de6']))
  })

  it('가는 선이 넓게 모이면 가장 밝은 색 대신 강조색으로 낮추고, 홀로 선 선은 그대로 둔다', () => {
    const bright = [245, 243, 248, 255] as const
    const rows = (every: number) => printed(filledWith(() => CLEAR), filledWith((_, row) => row % every === 0 ? bright : CLEAR))
    expect([rows(4)(12, 12), rows(SIDE)(12, 0)]).toEqual(['#b39de6', '#f5f3f8'])
    const firm = printed(filledWith(() => CLEAR), null, filledWith((_, row) => row % 4 === 0 ? bright : CLEAR))
    expect(firm(12, 12)).toBe('#f5f3f8')
  })

  it('트래커 색을 고르면 옅은 것은 그 색을 흐리게, 번쩍이는 상자만 다른 색으로 찍는다', () => {
    const picked = tinted(COLORS, { ink: '#ffe14a', strike: '#ff4a4a' })
    const colors = (faint: readonly [number, number, number, number]) => {
      const area = filledWith(() => CLEAR)
      new DitherScreen(picked).print(area as unknown as ImageData, { faint: filledWith((_, row) => row === 12 ? faint : CLEAR).data, firm: null }, 1)
      return [...area.data.slice(12 * SIDE * 4, 12 * SIDE * 4 + 3)]
    }
    const screen = new DitherScreen(picked)
    const solid = (rgb: readonly [number, number, number], alpha: number) => colors([...screen.solid(rgb, alpha).match(/\d+/g)!.slice(0, 3).map(Number), 255] as unknown as readonly [number, number, number, number])
    expect([solid([255, 225, 74], 1), solid([255, 74, 74], 1), solid([255, 74, 74], 0.2)]).toEqual([[255, 225, 74], [255, 74, 74], [255, 74, 74]])
    const [red, green, blue] = solid([255, 225, 74], 0.2)
    expect(red).toBeLessThan(160)
    expect(green / red).toBeGreaterThan(0.8)
    expect(blue).toBeLessThan(green)
  })

  function drawing() {
    sheets = []
    const { context, calls } = recorder()
    const canvas = new DitherCanvas(sheetContext(calls, context, { width: 200, height: 200 }), 100, 100, { colors: COLORS, paper: false })
    const [areas, faint, firm] = sheets.map((sheet) => sheet.calls)
    return { canvas, target: calls, areas, faint, firm }
  }
  const named = (calls: readonly Call[], name: string) => calls.filter(([called]) => called === name)

  it('작은 글자는 점으로 찍지 않고 한 가지 색으로 화면 해상도에 쓰고, 큰 글자는 도트로 찍는다', () => {
    const { canvas, target, areas, faint, firm } = drawing()
    canvas.fillStyle = 'rgba(245,243,248,0.9)'
    canvas.font = '500 5px Pretendard'
    canvas.fillText('KICK 73 Hz', 10, 10)
    expect([areas, faint, firm].flatMap((calls) => named(calls, 'fillText'))).toEqual([])
    canvas.font = '700 30px Pretendard'
    canvas.fillText('노을', 10, 40)
    expect(named(firm, 'fillText')).toHaveLength(1)
    canvas.finish()
    expect(named(target, 'fillText')).toEqual([['fillText', 'KICK 73 Hz', 10, 10]])
    const order = target.map(([name]) => name)
    expect(order.indexOf('drawImage')).toBeLessThan(order.indexOf('fillText'))
    expect(target.filter(([name, key]) => name === 'set' && key === 'fillStyle')).toEqual([['set', 'fillStyle', css([245, 243, 248])]])
    expect(target).toContainEqual(['scale', 2, 2])
  })

  it('나중에 칠한 면은 앞서 그은 선을 가린다', () => {
    const { canvas, faint } = drawing()
    canvas.strokeStyle = 'rgba(179,157,230,0.6)'
    canvas.beginPath(); canvas.moveTo(0, 50); canvas.lineTo(100, 50); canvas.stroke()
    expect(named(faint, 'stroke')).toHaveLength(1)
    canvas.fillStyle = '#19171b'
    canvas.fillRect(20, 20, 60, 60)
    expect(faint.slice(-3).map(([name, key, value]) => name === 'set' && key === 'fillStyle' ? 'ink' : value ?? name)).toContain('fill')
    expect(faint).toContainEqual(['set', 'globalCompositeOperation', 'destination-out'])
  })

  it('아주 흐린 선은 면에만 그려, 또렷한 선으로 부풀리지 않는다', () => {
    const { canvas, areas, faint, firm } = drawing()
    const line = (alpha: number) => { canvas.strokeStyle = `rgba(179,157,230,${alpha})`; canvas.beginPath(); canvas.moveTo(0, 50); canvas.lineTo(90, 70); canvas.stroke() }
    line(0.05)
    expect([areas, faint, firm].map((calls) => named(calls, 'stroke').length)).toEqual([1, 0, 0])
    line(0.5)
    expect([areas, faint, firm].map((calls) => named(calls, 'stroke').length)).toEqual([2, 1, 0])
    line(1)
    expect([areas, faint, firm].map((calls) => named(calls, 'stroke').length)).toEqual([2, 1, 1])
  })
})
