import { afterEach, describe, expect, it, vi } from 'vitest'
import { DotCanvas } from '@/features/editor/live/dotCanvas'
import type { Surface } from '@/features/editor/live/look'
import type { Box } from '@/features/editor/live/scene'
import type { SlotPainter } from '@/features/editor/live/slot'
import { Trail } from '@/features/editor/live/trail'
import { DOT_GLOBALS, KEPT, LOOK, SONG, SONG_END, keptHashes, moments, painterOf, recorder, type LiveStyle, type View } from './fixtures/liveCalls'
import { soundOf } from './fixtures/liveSound'
import kept from './fixtures/liveCallsKept.json'

type Rect = readonly [left: number, top: number, right: number, bottom: number]
interface Label { body: string; rect: Rect; clipped: boolean }
interface Drawn { labels: Label[]; shapes: Rect[]; rings: Rect[] }
type Size = readonly [width: number, height: number]

const SMALL = ['ring', 'spectrum', 'ridge', 'wave'] as const
const FOLLOWING = ['radar', 'graph', 'trail', 'heat', ...SMALL] as const
const STYLES = ['smooth', 'dots'] as const
const SIZES: readonly Size[] = [[290, 290], [638, 216], [600, 260], [260, 520], [900, 400], [304, 368], [368, 180], [496, 180]]
const LETTER = 0.6022
const STAR_RADIUS = 1

const MINIMUM_BOX: Readonly<Record<View, { width: number; height: number }>> = {
  radar: { width: 260, height: 200 },
  graph: { width: 220, height: 180 },
  trail: { width: 260, height: 180 },
  ring: { width: 104, height: 136 },
  spectrum: { width: 104, height: 136 },
  ridge: { width: 104, height: 136 },
  wave: { width: 104, height: 136 },
  bars: { width: 376, height: 110 },
  heat: { width: 240, height: 110 },
  rhythm: { width: 376, height: 110 }
}

const SMALL_SIZES: readonly Size[] = [[104, 170], [260, 136], [212, 136], [260, 260], [416, 136]]
const GAUGE_SIZES: readonly Size[] = [[288, 208], [348, 208], [376, 204]]
const GAUGE_SMALL_SIZES: readonly Size[] = [[180, 168], [200, 168], [264, 208], [174, 188]]
const SOUND = soundOf(SONG_END + 3)
const isSmall = (view: View): boolean => SMALL.some((name) => name === view)
const sizesOf = (view: View): readonly Size[] => [[MINIMUM_BOX[view].width, MINIMUM_BOX[view].height], ...isSmall(view) ? SMALL_SIZES : [], ...SIZES]
const sizesWithGaugeOf = (view: View): readonly Size[] => [...sizesOf(view), ...GAUGE_SIZES, ...isSmall(view) ? GAUGE_SMALL_SIZES : []]
const boxOf = ([width, height]: Size): Box => [40, 100, 40 + width, 100 + height]
const cases = FOLLOWING.flatMap((view) => STYLES.flatMap((style) => sizesWithGaugeOf(view).map((size) => [view, style, size] as const)))

function paintedBy(view: View, box: Box, style: LiveStyle): SlotPainter {
  return painterOf(view, box, style, isSmall(view) ? { ...SONG, sound: SOUND } : SONG)
}

function meet(a: Rect, b: Rect): Rect {
  return [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]
}

function within([left, top, right, bottom]: Rect, outer: Rect, slack = 0.01): boolean {
  return left >= outer[0] - slack && top >= outer[1] - slack && right <= outer[2] + slack && bottom <= outer[3] + slack
}

function overlap(a: Rect, b: Rect): boolean {
  const [left, top, right, bottom] = meet(a, b)
  return right - left > 0.01 && bottom - top > 0.01
}

function measuring(context: Surface, style: LiveStyle): Surface {
  const canvas = new DotCanvas([0, 0, 2, 2])
  return new Proxy(context, {
    get: (object, key) => {
      if (key !== 'measureText') return Reflect.get(object, key) as unknown
      return (body: string) => {
        canvas.font = object.font
        if (style === 'dots') return canvas.measureText(body)
        const size = Number(/([\d.]+)px/.exec(object.font)?.[1])
        return { width: body.length * size * LETTER, fontBoundingBoxAscent: size * 0.9, fontBoundingBoxDescent: size * 0.2 }
      }
    }
  })
}

function draw(view: View, box: Box, style: LiveStyle, moment: number, painter = paintedBy(view, box, style)): Drawn {
  const { context, calls } = recorder()
  const measured = measuring(context, style)
  painter.paint(measured, LOOK, moment)
  const drawn: Drawn = { labels: [], shapes: [], rings: [] }
  let state = { clip: box as Rect, dx: 0, dy: 0, clipped: false }
  const saved: (typeof state)[] = []
  let path: Rect[] = []
  let font = ''
  const put = (left: number, top: number, right: number, bottom: number): Rect => [left + state.dx, top + state.dy, right + state.dx, bottom + state.dy]
  for (const [name, ...args] of calls) {
    const [a, b, c, d] = args as number[]
    if (name === 'set') { if (args[0] === 'font') font = String(args[1]) }
    else if (name === 'save') saved.push(state)
    else if (name === 'restore') state = saved.pop() ?? state
    else if (name === 'translate') state = { ...state, dx: state.dx + a, dy: state.dy + b }
    else if (name === 'beginPath') path = []
    else if (name === 'clip') state = { ...state, clip: meet(state.clip, path[0]), clipped: true }
    else if (name === 'rect' || name === 'roundRect') path.push(put(a, b, a + c, b + d))
    else if (name === 'moveTo' || name === 'lineTo') path.push(put(a, b, a, b))
    else if (name === 'arc') {
      path.push(put(a - c, b - c, a + c, b + c))
      if (c > STAR_RADIUS) drawn.rings.push(put(a - c, b - c, a + c, b + c))
    } else if (name === 'fillRect') drawn.shapes.push(meet(put(a, b, a + c, b + d), state.clip))
    else if (name === 'stroke' || name === 'fill') {
      const stars = path.length === 1 && path[0][2] - path[0][0] === 2 * STAR_RADIUS
      if (!stars) drawn.shapes.push(...path.map((shape) => state.clipped ? meet(shape, state.clip) : shape).filter(([left, top, right, bottom]) => right >= left && bottom >= top))
    } else if (name === 'fillText') {
      context.font = font
      const height = style === 'dots' ? (font.startsWith('700 13') ? 14 : 10) : Number(/([\d.]+)px/.exec(font)?.[1]) * 0.72
      drawn.labels.push({ body: String(args[0]), rect: put(b, c - height, b + measured.measureText(String(args[0])).width, c), clipped: state.clipped })
    }
  }
  return drawn
}

function frames(view: View, size: Size, style: LiveStyle, step = 0.25): Drawn[] {
  const box = boxOf(size)
  const painter = paintedBy(view, box, style)
  return moments(step).map((moment) => draw(view, box, style, moment, painter))
}

function extent(drawn: readonly Drawn[]): Size {
  const shapes = drawn.flatMap(({ shapes }) => shapes)
  const edge = (index: 0 | 1 | 2 | 3, pick: (a: number, b: number) => number) => shapes.map((shape) => shape[index]).reduce((a, b) => pick(a, b))
  return [edge(2, Math.max) - edge(0, Math.min), edge(3, Math.max) - edge(1, Math.min)]
}

afterEach(() => { vi.unstubAllGlobals() })

describe('기존 칸의 그림', () => {
  it('칸을 따라가게 고치기 전 코드에서 떠 둔 Canvas 호출·도트와 같다', () => {
    for (const [name, value] of Object.entries(DOT_GLOBALS)) vi.stubGlobal(name, value)
    expect(Object.keys(kept)).toHaveLength(KEPT.length * 3)
    expect(keptHashes()).toEqual(kept)
  })
})

describe('여러 크기의 칸', () => {
  it.each(cases)('%s %s %j: 도형과 고정 글자가 칸 안에 있다', (view, style, size) => {
    const box = boxOf(size)
    const slack = view === 'graph' ? 4 : 0.01
    for (const { labels, shapes } of frames(view, size, style)) {
      for (const shape of shapes) if (!within(shape, box, slack)) expect.fail(`도형 ${shape.join(',')} 칸 ${box.join(',')}`)
      for (const { body, rect, clipped } of labels) if (!clipped && !within(rect, box)) expect.fail(`${body} ${rect.join(',')} 칸 ${box.join(',')}`)
    }
  })

  it.each(cases.filter(([view]) => view !== 'heat'))('%s %s %j: 고정 글자끼리 겹치지 않는다', (view, style, size) => {
    for (const { labels } of frames(view, size, style)) {
      const fixed = labels.filter((label) => !label.clipped)
      fixed.forEach((label, index) => {
        for (const other of fixed.slice(index + 1)) {
          if (other.body !== label.body && overlap(label.rect, other.rect)) expect.fail(`${label.body} ${label.rect.join(',')} / ${other.body} ${other.rect.join(',')}`)
        }
      })
    }
  })

  it.each(STYLES.flatMap((style) => sizesWithGaugeOf('graph').map((size) => [style, size] as const)))('그래프 %s %j: 노드 고리가 머리 글과 겹치지 않는다', (style, size) => {
    for (const { labels, rings } of frames('graph', size, style)) {
      for (const { body, rect } of labels) for (const ring of rings) if (overlap(rect, ring)) expect.fail(`${body} ${rect.join(',')} / ${ring.join(',')}`)
    }
  })

  it.each(sizesWithGaugeOf('trail'))('멜로디 트레일 %d×%d: 지금 음과 그 이름이 칸 가장자리로 밀리지 않는다', (...size) => {
    const box = boxOf(size)
    const painter = painterOf('trail', box, 'smooth')
    if (!(painter instanceof Trail)) throw new Error('트레일이 아니다')
    for (const moment of moments(1 / 30)) {
      const page = painter.page(moment)
      const head = page && painter.head(page, moment)
      if (!page || !head) continue
      const [x, y] = painter.screen(painter.camera(page, moment), head)
      if (!within([x - 11, y, x + 11, y + 24], [box[0], box[1] + 34, box[2], box[3]])) expect.fail(`${moment}초 ${x - box[0]},${y - box[1]}`)
    }
  })

  it('원형 박자 계기는 짧은 쪽을 따라 커진다', () => {
    const radius = (size: Size) => Math.max(...draw('ring', boxOf(size), 'smooth', 2).rings.map(([left, , right]) => (right - left) / 2))
    for (const size of [[104, 170], [260, 136], [290, 290], [900, 400]] as const) expect(radius(size)).toBeCloseTo(Math.min(...size) * 0.43)
  })

  it.each(FOLLOWING.filter((view) => view !== 'ring').flatMap((view) => STYLES.map((style) => [view, style] as const)))('%s %s: 크기 차이가 뚜렷한 칸끼리는 칸이 커지면 그림이 차지하는 폭과 높이도 커진다', (view, style) => {
    const measured = sizesOf(view).map((size) => ({ size, drawn: extent(frames(view, size, style)) }))
    let compared = 0
    for (const small of measured) {
      for (const large of measured) {
        if (large.size[0] < small.size[0] || large.size[1] < small.size[1]) continue
        for (const side of [0, 1] as const) {
          if (large.size[side] === small.size[side]) continue
          compared += 1
          const grown = (large.drawn[side] - small.drawn[side]) / (large.size[side] - small.size[side])
          expect([small.size, large.size, side, grown > 0.5]).toEqual([small.size, large.size, side, true])
        }
      }
    }
    expect(compared).toBeGreaterThan(8)
  })
})

describe('레이더', () => {
  const radius = (size: Size) => Math.max(...draw('radar', boxOf(size), 'smooth', 2).rings.map(([left, , right]) => (right - left) / 2))
  const readouts = (size: Size) => draw('radar', boxOf(size), 'smooth', 2).labels.filter(({ body }) => ['NOTE', 'PACE'].includes(body)).map(({ rect }) => rect)

  it('원은 짧은 쪽을 따라 커진다', () => {
    expect(radius([260, 260])).toBe(76)
    expect(radius([290, 290])).toBe(91)
    expect(radius([600, 260])).toBeCloseTo(102, 9)
    expect(radius([900, 400])).toBe(172)
    expect(radius([260, 520])).toBe(76)
  })

  it('가로로 긴 칸은 음 정보를 원 옆에, 아니면 원 아래에 둔다', () => {
    for (const size of [[638, 216], [600, 260], [900, 400]] as const) for (const [left, top] of readouts(size)) { expect(left).toBeGreaterThan(40 + 2 * radius(size)); expect(top).toBeLessThan(100 + size[1]) }
    for (const size of [[260, 260], [290, 290], [260, 520]] as const) for (const [, top] of readouts(size)) expect(top).toBeGreaterThan(100 + 2 * radius(size))
  })
})

describe('최소 칸 크기', () => {
  it('네모 칸 그림의 최소 크기는 260×260보다 크지 않고, 길쭉한 칸 그림은 지금 칸에 들어간다', () => {
    for (const view of ['radar', 'graph', 'trail'] as const) { expect(MINIMUM_BOX[view].width).toBeLessThanOrEqual(260); expect(MINIMUM_BOX[view].height).toBeLessThanOrEqual(260) }
    for (const view of ['bars', 'heat', 'rhythm'] as const) { expect(MINIMUM_BOX[view].width).toBeLessThanOrEqual(924); expect(MINIMUM_BOX[view].height).toBeLessThanOrEqual(110) }
  })

  it.each(STYLES)('음정 막대 %s: 좁은 칸에서도 고정 글자와 도형이 칸 안에 있고 지금 선 뒤로 다음 음이 보인다', (style) => {
    const box = boxOf([376, 160])
    const drawn = frames('bars', [376, 160], style)
    for (const { labels, shapes } of drawn) {
      for (const { rect } of labels) expect(within(rect, box)).toBe(true)
      for (const shape of shapes) expect(within(shape, box)).toBe(true)
    }
    expect(drawn.some(({ shapes }) => shapes.some(([left, , right]) => left > box[0] + 215 && right - left > 4))).toBe(true)
  })

  it.each(STYLES)('노트 하이웨이 %s: 최소 칸에서 글자가 겹치지 않고 칸 안에 있다', (style) => {
    const { width, height } = MINIMUM_BOX.rhythm
    for (const { labels } of frames('rhythm', [width, height], style, 1)) {
      labels.forEach((label, index) => {
        expect(within(label.rect, boxOf([width, height]))).toBe(true)
        for (const other of labels.slice(index + 1)) expect([label.body, other.body, overlap(label.rect, other.rect)]).toEqual([label.body, other.body, false])
      })
    }
  })
})
