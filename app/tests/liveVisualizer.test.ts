import { describe, expect, it, vi } from 'vitest'
import type { SceneLayout, SquareView, VisualizerScene } from '@/lib/api'
import type { OutlinesOff } from '@/features/editor/outlines'
import { skipArt } from './fixtures/skipArt'
import { DOT_GLOBALS } from './fixtures/liveCalls'
import { DotCanvas } from '@/features/editor/live/dotCanvas'
import { livePainters, lookOf } from '@/features/editor/live/live'
import { color, type Look, type Surface } from '@/features/editor/live/look'
import { INK } from '@/features/editor/live/palette'
import { Bars } from '@/features/editor/live/bars'
import { Graph } from '@/features/editor/live/graph'
import { Radar } from '@/features/editor/live/radar'
import { FPS, LINGER_SECONDS, held, type Held } from '@/features/editor/live/scene'
import { FREEZE_LEAD, RESUME_SECONDS, REST_STRENGTH, paintFrame, shotsAt, type FadeLayer, type SlotPainter } from '@/features/editor/live/slot'
import { Trail } from '@/features/editor/live/trail'

type Call = readonly [string, ...unknown[]]

function recorder(): { context: Surface; calls: Call[] } {
  const calls: Call[] = []
  const state: Record<string, unknown> = { font: '10px sans-serif' }
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]) }
  const methods = ['save', 'restore', 'beginPath', 'rect', 'clip', 'fillRect', 'strokeRect', 'clearRect', 'moveTo', 'lineTo', 'quadraticCurveTo', 'arc', 'roundRect', 'stroke', 'fill', 'fillText', 'strokeText', 'setTransform', 'translate', 'scale', 'drawImage']
  const target: Record<string, unknown> = Object.fromEntries(methods.map((name) => [name, record(name)]))
  target.getTransform = () => ({ a: 1 })
  target.measureText = (body: string) => ({ width: body.length * 7, fontBoundingBoxAscent: 9, fontBoundingBoxDescent: 3 })
  const context = new Proxy(target, {
    get: (object, key: string) => key in object ? object[key] : state[key],
    set: (_, key: string, value: unknown) => { state[key] = value; calls.push(['set', key, value]); return true }
  })
  return { context: context as unknown as Surface, calls }
}

const scene: VisualizerScene = {
  notes: [[1, 1.5, 60], [1.6, 2.2, 64], [2.3, 3, 67], [3.1, 3.6, 65], [3.7, 4.5, 62], [10, 11, 72]],
  levels: Array.from({ length: 300 }, (_, index) => (index % 10) / 10),
  level_rate: 20,
  shade: [[0, 'dark'], [3, 'light']],
  boxes: { square: [40, 448, 300, 708], wide: [316, 598, 1240, 708] }
}
const look: Look = { shade: scene.shade, opacity: 60 }
const fakeLayer = (): FadeLayer => ({ context: recorder().context, image: {} as CanvasImageSource })

function frame(painter: SlotPainter, moment: number): Call[] {
  const { context, calls } = recorder()
  paintFrame(context, [painter], look, moment, 1, fakeLayer)
  return calls
}

function texts(calls: Call[]): unknown[] {
  return calls.filter((call) => call[0] === 'fillText').map((call) => call[1])
}

describe('실시간 비주얼라이저', () => {
  it('어떤 조합이든 고른 칸마다 그리는 부품이 하나씩 생긴다', () => {
    for (const square of ['off', 'radar', 'graph', 'trail'] as const) {
      for (const wide of ['off', 'bars', 'heat', 'rhythm'] as const) {
        expect([square, wide, livePainters(scene, square, wide, 0).length]).toEqual([square, wide, Number(square !== 'off') + Number(wide !== 'off')])
      }
    }
  })

  it.each(['smooth', 'dots', 'rpg'] as const)('%s 세로 그림은 켠 칸 셋을 제자리에 그리고, 쉬는 구간에도 판과 그림을 남긴다', (style) => {
    const layout: SceneLayout = { name: 'tall', picture: [28, 28, 268, 636], canvas: { smooth: '#E9ECF2', dots: '#0C0A07', rpg: '#F3E3BE' }, panels_stay: true }
    const boxes = { square: [962, 28, 1252, 318], wide: [296, 420, 934, 636], second: [962, 346, 1252, 636] } as VisualizerScene['boxes']
    const tall: VisualizerScene = { ...scene, layout, boxes }
    const painters = livePainters(tall, 'radar', 'bars', 0, style, { second: 'graph' })
    expect(painters.map(({ box }) => box)).toEqual([boxes.square, boxes.wide, boxes.second])
    expect(livePainters(tall, 'radar', 'off', 0, style, { second: 'off' }).map(({ box }) => box)).toEqual([boxes.square])
    const parts = (data: VisualizerScene, moment: number) => {
      const seen: string[] = []
      const watched = painters.map(({ box, spans, trail }): SlotPainter => ({ box, spans, trail, paint: () => {}, cover: (_context, _look, _moment, _scale, part) => { seen.push(part ?? 'whole') } }))
      paintFrame(recorder().context, watched, lookOf(data, 100, style), moment, 1, fakeLayer)
      return seen
    }
    const resting = ['panel', 'drawing', 'panel', 'drawing', 'panel', 'drawing']
    expect(parts(tall, 30)).toEqual(resting)
    expect(parts({ ...tall, layout: undefined }, 30)).toEqual(resting)
    expect(parts(tall, 2)).toEqual(['whole', 'whole', 'whole'])
  })

  it.each(['smooth', 'dots', 'rpg'] as const)('%s 비주얼라이저 칸은 모두 테두리가 있고, 끈 칸과 띠에는 그리지 않는다', (style) => {
    const boxes = { square: [988, 28, 1252, 260], wide: [176, 420, 960, 636], second: [988, 288, 1252, 636] } as VisualizerScene['boxes']
    const layout: SceneLayout = { name: 'collage', picture: [28, 28, 268, 240], canvas: { smooth: '#E9ECF2', dots: '#0C0A07', rpg: '#F3E3BE' }, panels_stay: true }
    for (const [name, value] of Object.entries(DOT_GLOBALS)) vi.stubGlobal(name, value)
    const art = skipArt()
    const framed = (borders: Partial<SceneLayout>, off: OutlinesOff = [], square: SquareView = 'radar') => {
      const collage: VisualizerScene = { ...scene, boxes, layout: { ...layout, ...borders } }
      const seen: unknown[] = []
      const strokes = vi.spyOn(DotCanvas.prototype, 'strokeRect').mockImplementation((left, top) => { seen.push([left - 0.5, top - 0.5]) })
      const { context, calls } = recorder()
      paintFrame(context, livePainters(collage, square, 'bars', 0, style, { second: 'trail' }), lookOf(collage, 100, style, off), 30, 1, fakeLayer)
      strokes.mockRestore()
      return [...seen, ...calls.filter((call) => call[0] === 'strokeRect').map((call) => [Number(call[1]) - 0.5, Number(call[2]) - 0.5])]
    }
    for (const square of ['radar', 'string'] as const) {
      expect(framed({}, [], square)).toEqual([[988, 28], [176, 420], [988, 288]])
      expect(framed({}, ['square', 'second', 'lyrics'], square)).toEqual([[176, 420]])
      expect(framed({}, ['wide', 'fifth'], square)).toEqual([[988, 28], [988, 288]])
      expect(framed({ name: 'strip', ruled: true }, ['square'], square)).toEqual([])
    }
    art.mockRestore()
    vi.unstubAllGlobals()
  })

  it('쉬는 구간으로 들어가는 동안 판은 그대로 두고 그림만 흐려진다', () => {
    const [painter] = livePainters(scene, 'radar', 'off', 0)
    const seen: string[] = []
    const watched: SlotPainter = { box: painter.box, spans: painter.spans, trail: painter.trail, paint: () => {}, cover: (_context, _look, _moment, _scale, part) => { seen.push(part ?? 'whole') } }
    paintFrame(recorder().context, [watched], look, 4.58, 1, fakeLayer)
    expect(seen).toEqual(['panel', 'drawing'])
  })

  it('레이더는 시각만으로 그림이 정해진다: 순서를 바꾸거나 멀리 탐색했다 돌아와도 같은 프레임', () => {
    const [painter] = livePainters(scene, 'radar', 'off', 0) as Radar[]
    const moments = Array.from({ length: 6 * FPS }, (_, index) => index / FPS)
    const forward = moments.map((moment) => frame(painter, moment))
    const backward = [...moments].reverse().map((moment) => frame(painter, moment)).reverse()
    expect(backward).toEqual(forward)
    frame(painter, 12)
    expect(frame(painter, 2)).toEqual(forward[2 * FPS])
    const [fresh] = livePainters(scene, 'radar', 'off', 0) as Radar[]
    expect(frame(fresh, 2)).toEqual(forward[2 * FPS])
  })

  it('부르는 음의 이름·주파수와 키 이동을 보이고, 노래가 쉬는 동안은 마지막 음을 흐리게 남긴다', () => {
    const [painter] = livePainters(scene, 'radar', 'off', 0) as Radar[]
    expect(texts(frame(painter, 1.8))).toEqual(expect.arrayContaining(['E', 'E4', '329.6 Hz', '+4 · M3 ▲']))
    const [moved] = livePainters(scene, 'radar', 'off', -2) as Radar[]
    expect(texts(frame(moved, 1.8))).toEqual(expect.arrayContaining(['D4', '293.7 Hz']))
    for (const [moment, kept] of [[7, ['D4', '293.7 Hz']], [100, ['C5', '523.3 Hz']]] as const) {
      const calls: Call[] = []
      const { context, calls: outer } = recorder()
      paintFrame(context, [painter], look, moment, 1, () => { const made = recorder(); return { context: new Proxy(made.context, { get: (target, key) => key === 'fillText' ? (...args: unknown[]) => { calls.push(['fillText', ...args]) } : Reflect.get(target, key) as unknown }), image: {} as CanvasImageSource } })
      expect(outer.filter(([name]) => name === 'fillRect')).toHaveLength(1)
      expect(outer.find((call) => call[0] === 'set' && call[1] === 'globalAlpha')?.[2]).toBeCloseTo(REST_STRENGTH, 2)
      expect(texts(calls)).toEqual(expect.arrayContaining(['NOTE', 'FREQ', ...kept]))
      expect(texts(calls).filter((body) => String(body).endsWith('Hz'))).toHaveLength(kept.length / 2)
    }
  })

  it('쉼 동안 다음 음이 올 때까지 앞 음을 지금 음으로 둔다', () => {
    const notes = [{ start: 1, end: 1.5, midi: 60 }, { start: 2.5, end: 3, midi: 64 }, { start: 6, end: 6.5, midi: 67 }, { start: 6.6, end: 7, midi: 69 }]
    const spans = (entries: readonly Held[]) => entries.map(({ start, end }) => [start, end])
    expect(spans(held(notes))).toEqual([[1, 1.5], [2.5, 3], [6, 6.6], [6.6, 7]])
    expect(spans(held(notes, LINGER_SECONDS))).toEqual([[1, 2.5], [2.5, 6], [6, 6.6], [6.6, Infinity]])
  })

  it('레이더는 쉼 동안 앞 음의 이름과 주파수를 그대로 보인다', () => {
    const [painter] = livePainters(scene, 'radar', 'off', 0) as Radar[]
    const { context, calls } = recorder()
    painter.paint(context, look, 7.5)
    expect(texts(calls)).toEqual(expect.arrayContaining(['D', 'D4', '293.7 Hz']))
  })

  it('레이더 바늘은 새 음 자리를 살짝 지나쳤다가 스프링처럼 돌아와 멈춘다', () => {
    const [painter] = livePainters(scene, 'radar', 'off', 0) as Radar[]
    const source = painter.point(60)
    const target = painter.point(64)
    const reach = (moment: number) => {
      const [x, y] = painter.needle(moment, 1)
      return ((x - source[0]) * (target[0] - source[0]) + (y - source[1]) * (target[1] - source[1])) / ((target[0] - source[0]) ** 2 + (target[1] - source[1]) ** 2)
    }
    expect(reach(1.6)).toBeCloseTo(0, 9)
    const swing = Array.from({ length: 15 }, (_, index) => reach(1.6 + index / FPS))
    expect(Math.max(...swing)).toBeGreaterThan(1.05)
    expect(Math.max(...swing)).toBeLessThan(1.25)
    expect(painter.needle(2.1, 1)).toEqual(target)
  })

  it('레이더는 바늘과 따로 스윕이 계속 돌고, 음이 바뀐 직후에는 그 자리에서 물결이 퍼진다', () => {
    const [painter] = livePainters(scene, 'radar', 'off', 0) as Radar[]
    expect(painter.sweepAngle(2.5)).not.toBeCloseTo(painter.sweepAngle(2), 3)
    const [x, y] = painter.point(64)
    const ripples = (moment: number) => frame(painter, moment).filter((call) => call[0] === 'arc' && call[1] === x && call[2] === y && (call[3] as number) > 12).length
    expect(ripples(1.65)).toBe(1)
    expect(ripples(2.2)).toBe(0)
    const quiet = recorder()
    painter.paint(quiet.context, look, 9.3)
    expect(quiet.calls.filter((call) => call[0] === 'arc' && call[1] === 140 && call[2] === 552).length).toBeGreaterThan(3)
  })

  it('들고 날 때는 칸을 따로 그려 통째로 옅게 겹친다', () => {
    const [painter] = livePainters(scene, 'radar', 'off', 0) as Radar[]
    const fading = frame(painter, 4.58)
    expect(fading.filter((call) => call[0] === 'drawImage')).toHaveLength(1)
    const alpha = fading.find((call) => call[0] === 'set' && call[1] === 'globalAlpha')?.[2]
    expect(alpha).toBeCloseTo((1 + REST_STRENGTH) / 2, 1)
    expect(frame(painter, 9.8).filter((call) => call[0] === 'drawImage')).toHaveLength(2)
    expect(frame(painter, 10.5).some((call) => call[0] === 'drawImage')).toBe(false)
  })

  it('페이드 레이어가 칸보다 커도 칸 크기만큼만 잘라 칸 자리에 놓는다', () => {
    const [painter] = livePainters(scene, 'radar', 'off', 0) as Radar[]
    const image = { width: 2000, height: 1500 } as unknown as CanvasImageSource
    const { context, calls } = recorder()
    paintFrame(context, [painter], look, 8.6, 1.5, () => ({ context: recorder().context, image }))
    expect(calls.filter((call) => call[0] === 'drawImage')).toEqual([['drawImage', image, 0, 0, 390, 390, 40, 448, 260, 260]])
  })

  it('페이드 레이어를 못 만들면 칸을 바로 옅게 그린다', () => {
    const [painter] = livePainters(scene, 'radar', 'off', 0) as Radar[]
    const { context, calls } = recorder()
    paintFrame(context, [painter], look, 4.58, 1, () => null)
    expect(calls.some((call) => call[0] === 'drawImage')).toBe(false)
    expect(calls.find((call) => call[0] === 'set' && call[1] === 'globalAlpha')?.[2]).toBeCloseTo((1 + REST_STRENGTH) / 2, 1)
    expect(calls.some((call) => call[0] === 'fillText')).toBe(true)
  })

  it('바탕이 바뀌는 동안 색을 섞고, 투명도 0은 불투명이다', () => {
    expect(color(look, INK, 1)).toBe('rgba(242,246,255,1)')
    expect(color(look, INK, 5)).toBe('rgba(32,36,46,1)')
    expect(color(look, INK, 3)).toBe('rgba(137,141,151,1)')
  })

  it.each(['graph', 'trail'] as const)('%s는 시각만으로 그림이 정해진다: 순서를 바꾸거나 멀리 탐색했다 돌아와도 같은 프레임', (style) => {
    const [painter] = livePainters(scene, style, 'off', 0)
    const moments = Array.from({ length: 12 * FPS }, (_, index) => index / FPS)
    const forward = moments.map((moment) => frame(painter, moment))
    const backward = [...moments].reverse().map((moment) => frame(painter, moment)).reverse()
    expect(backward).toEqual(forward)
    frame(painter, 11)
    expect(frame(painter, 2.5)).toEqual(forward[2.5 * FPS])
    const [fresh] = livePainters(scene, style, 'off', 0)
    expect(frame(fresh, 2.5)).toEqual(forward[2.5 * FPS])
    expect(frame(fresh, 2.51)).toEqual(frame(painter, 2.51))
  })

  it('그래프는 곡 전체 움직임을 미리 계산하고, 프레임 사이 시각은 앞뒤 프레임 자리 사이에 둔다', () => {
    const [painter] = livePainters(scene, 'graph', 'off', 0) as Graph[]
    expect(painter.motion.frames).toBe(Math.round(13 * FPS) + 1)
    const before = painter.points(2)
    const after = painter.points(2 + 1 / FPS)
    const middle = painter.points(2 + 0.5 / FPS)
    middle.forEach(([x, y], node) => {
      expect(x).toBeGreaterThanOrEqual(Math.min(before[node][0], after[node][0]) - 1e-3)
      expect(x).toBeLessThanOrEqual(Math.max(before[node][0], after[node][0]) + 1e-3)
      expect(y).toBeGreaterThanOrEqual(Math.min(before[node][1], after[node][1]) - 1e-3)
      expect(y).toBeLessThanOrEqual(Math.max(before[node][1], after[node][1]) + 1e-3)
    })
    for (let index = 0; index < painter.motion.frames; index++) expect(painter.frame(index / FPS)).toEqual({ index, mix: 0 })
    expect(painter.frame(-1)).toEqual({ index: 0, mix: 0 })
    expect(painter.frame(100)).toEqual({ index: painter.motion.frames - 1, mix: 0 })
    expect(texts(frame(painter, 2))).toEqual(expect.arrayContaining(['NODES 2 · LINKS 1', 'E4']))
  })

  it('키를 옮기면 그래프 노드 이름과 멜로디 트레일 음 이름이 따라 바뀐다', () => {
    expect(texts(frame(livePainters(scene, 'graph', 'off', 2)[0], 2))).toContain('F#4')
    expect(texts(frame(livePainters(scene, 'trail', 'off', -1)[0], 1.8))).toContain('D#4')
  })

  it.each([['radar', 'off'], ['graph', 'off'], ['trail', 'off'], ['off', 'bars'], ['off', 'heat'], ['off', 'rhythm']] as const)('%s %s 칸은 노래가 길게 쉬면 마지막 음을 부르던 화면에서 멈춰 있는다', (square, wide) => {
    const [painter] = livePainters({ ...scene, notes: [...scene.notes.slice(0, -1), [60, 61, 72]] }, square, wide, 0)
    const content = (moment: number) => {
      const layers: Call[][] = []
      paintFrame(recorder().context, [painter], look, moment, 1, () => { const { context, calls } = recorder(); layers.push(calls); return { context, image: {} as CanvasImageSource } })
      return layers
    }
    const last = recorder()
    painter.paint(last.context, { ...look, shade: [[0, 'light']] }, 4.5 - FREEZE_LEAD)
    const [resting, ...others] = content(10)
    expect(others).toEqual([])
    expect(content(25)).toEqual([resting])
    expect(resting.filter(([name]) => name === 'fillText' || name === 'stroke' || name === 'fill')).toEqual(last.calls.filter(([name]) => name === 'fillText' || name === 'stroke' || name === 'fill'))
  })

  it('쉬는 길이와 자리에 따라 멈춘 화면·흐린 정도·다음 화면과 겹치는 몫이 정해진다', () => {
    const spans = [[2, 12], [20, 32]] as const
    const at = (moment: number, more: { rise?: number; steady?: boolean } = {}) => shotsAt({ spans, trail: 2, rise: 1, ...more }, moment)
    const held = 10 - FREEZE_LEAD
    expect(at(1)).toEqual([{ moment: 1, strength: REST_STRENGTH, share: 1 }])
    expect(at(5)).toEqual([{ moment: 5, strength: 1, share: 1 }])
    expect(at(held)).toEqual([{ moment: held, strength: 1, share: 1 }])
    expect(at(20.9)).toEqual([{ moment: held, strength: REST_STRENGTH, share: 1 }])
    expect(at(20.9, { steady: true })).toEqual([{ moment: 20.9, strength: 1, share: 1 }])
    const [before, after] = at(21 + RESUME_SECONDS / 2)
    expect(before).toEqual({ moment: held, strength: REST_STRENGTH, share: 1 })
    expect([after.moment, after.strength]).toEqual([21 + RESUME_SECONDS / 2, 1])
    expect(after.share).toBeCloseTo(0.5)
    expect(at(21 + RESUME_SECONDS + 0.01)).toEqual([{ moment: 21 + RESUME_SECONDS + 0.01, strength: 1, share: 1 }])
    expect(at(100)).toEqual([{ moment: 30 - FREEZE_LEAD, strength: REST_STRENGTH, share: 1 }])
    expect(shotsAt({ spans: [[0, 9]], trail: 2, rise: 1 }, 0.1)).toEqual([{ moment: 0.1, strength: 1, share: 1 }])
  })

  it('멈춘 동안에도 바탕의 밝기 변화는 지금 시각을 따른다', () => {
    const [painter] = livePainters(scene, 'radar', 'off', 0)
    const colors = (shade: Look['shade']) => {
      const { context, calls } = recorder()
      paintFrame(recorder().context, [painter], { ...look, shade }, 8, 1, () => ({ context, image: {} as CanvasImageSource }))
      return calls
    }
    expect(colors([[0, 'dark'], [6, 'light']])).toEqual(colors([[0, 'light']]))
    expect(colors([[0, 'dark']])).not.toEqual(colors([[0, 'light']]))
  })

  it('멜로디 트레일의 별은 고정 시드라 매번 같은 자리이고 칸 안에 있다', () => {
    const [first] = livePainters(scene, 'trail', 'off', 0) as Trail[]
    const [second] = livePainters(scene, 'trail', 'off', 3) as Trail[]
    expect(first.stars).toHaveLength(14)
    expect(second.stars).toEqual(first.stars)
    for (const [x, y] of first.stars) {
      expect(x).toBeGreaterThanOrEqual(50); expect(x).toBeLessThanOrEqual(290)
      expect(y).toBeGreaterThanOrEqual(478); expect(y).toBeLessThanOrEqual(698)
    }
  })

  it.each(['bars', 'heat', 'rhythm'] as const)('%s는 시각만으로 그림이 정해진다: 순서를 바꾸거나 멀리 탐색했다 돌아와도 같은 프레임', (style) => {
    const [painter] = livePainters(scene, 'off', style, 0)
    const moments = Array.from({ length: 13 * FPS }, (_, index) => index / FPS)
    const forward = moments.map((moment) => frame(painter, moment))
    const backward = [...moments].reverse().map((moment) => frame(painter, moment)).reverse()
    expect(backward).toEqual(forward)
    expect(forward.filter((calls) => calls.length > 0).length).toBeGreaterThan(FPS)
    frame(painter, 12)
    expect(frame(painter, 1.7)).toEqual(forward[Math.round(1.7 * FPS)])
    const [fresh] = livePainters(scene, 'off', style, 0)
    expect(frame(fresh, 1.7)).toEqual(forward[Math.round(1.7 * FPS)])
  })

  it('두 칸을 고르면 네모 칸과 길쭉한 칸을 각자 자리에 그리고, 키를 옮기면 길쭉한 칸 음 이름도 바뀐다', () => {
    const painters = livePainters(scene, 'radar', 'bars', 0)
    expect(painters.map((painter) => painter.constructor)).toEqual([Radar, Bars])
    expect(painters.map((painter) => painter.box)).toEqual([scene.boxes.square, scene.boxes.wide])
    const { context, calls } = recorder()
    paintFrame(context, painters, look, 1.8, 1, fakeLayer)
    expect(calls.filter((call) => call[0] === 'strokeRect')).toEqual([['strokeRect', 40.5, 448.5, 259, 259], ['strokeRect', 316.5, 598.5, 923, 109]])
    expect(texts(frame(livePainters(scene, 'off', 'bars', 0)[0], 1.8))).toContain('E4')
    expect(texts(frame(livePainters(scene, 'off', 'bars', 2)[0], 1.8))).toContain('F#4')
    expect(texts(frame(livePainters(scene, 'off', 'rhythm', 0)[0], 1.8))).toEqual(expect.arrayContaining(['LEAD', 'C', 'B']))
  })

  it('음정 막대·노트 하이웨이는 쉼에서 앞 음을 붙잡지 않는다', () => {
    const bars = livePainters(scene, 'off', 'bars', 0)[0]
    const rhythm = livePainters(scene, 'off', 'rhythm', 0)[0]
    expect(texts(frame(bars, 4.3))).toContain('D4')
    expect(texts(frame(bars, 5.2))).not.toContain('D4')
    const ringsAt = (moment: number) => frame(rhythm, moment).filter((call) => call[0] === 'set' && call[1] === 'lineWidth' && call[2] === 1.8).length
    expect(ringsAt(4.3)).toBe(1)
    expect(ringsAt(5.2)).toBe(0)
  })

  it('음정 막대는 부르는 막대에만 빛 번짐을 걸고, 번짐 크기는 화면 배율을 따른다', () => {
    const [bars] = livePainters(scene, 'off', 'bars', 0)
    const filters = (moment: number, scale: number) => {
      const { context, calls } = recorder()
      const scaled = new Proxy(context, { get: (object, key) => key === 'getTransform' ? () => ({ a: scale }) : Reflect.get(object, key) as unknown })
      bars.paint(scaled, look, moment)
      return calls.filter((call) => call[0] === 'set' && call[1] === 'shadowBlur').map((call) => call[2])
    }
    expect(filters(1.8, 1)).toEqual([4, 0])
    expect(filters(1.8, 1.5)).toEqual([6, 0])
    expect(filters(5.2, 1)).toEqual([])
  })

  describe('멜로디 트레일', () => {
    const steps = [60, 62, 64, 65, 67, 65, 64, 62, 60, 62, 64, 67, 72, 71, 69, 67]
    const long: VisualizerScene = { ...scene, notes: steps.map((midi, index): [number, number, number] => [1 + index * 0.6, 1.5 + index * 0.6, midi]), shade: [[0, 'dark']] }
    const [painter] = livePainters(long, 'trail', 'off', 0) as Trail[]
    const [, top, right, bottom] = long.boxes.square

    it('줄이 바뀌는 곳은 칸 끝에서 바깥으로 볼록한 곡선으로 돌아 다음 줄로 내려간다', () => {
      const page = painter.pages[0]
      const turns = page.segments.filter((segment) => segment.bend !== 0)
      expect(turns.length).toBeGreaterThan(0)
      expect(page.rows.length).toBe(turns.length + 1)
      expect(turns.length).toBeGreaterThan(1)
      expect(turns.map((segment) => Math.sign(segment.bend))).toEqual(turns.map((_, index) => index % 2 === 0 ? 1 : -1))
      for (const segment of turns) {
        const after = page.segments[page.segments.indexOf(segment) + 1]
        expect(after.line.slice(0, 2)).toEqual(segment.line.slice(2))
        expect(after.appear).toBeCloseTo(segment.appear + segment.duration, 9)
      }
      expect(page.segments.map((segment) => segment.appear)).toEqual([...page.segments.map((segment) => segment.appear)].sort((a, b) => a - b))
      const [turn] = turns
      expect(turn.bend).toBeGreaterThan(0)
      expect(turn.line[3]).toBeGreaterThan(turn.line[1])
      const curves = frame(painter, turn.appear + turn.duration).filter((call) => call[0] === 'quadraticCurveTo')
      expect(curves.length).toBeGreaterThan(0)
      expect(curves.some((call) => (call[1] as number) > turn.line[0])).toBe(true)
    })

    it('줄이 여러 번 바뀌어도 시각만으로 그림이 정해진다', () => {
      const moments = Array.from({ length: 12 * FPS }, (_, index) => index / FPS)
      const forward = moments.map((moment) => frame(painter, moment))
      expect([...moments].reverse().map((moment) => frame(painter, moment)).reverse()).toEqual(forward)
      const [fresh] = livePainters(long, 'trail', 'off', 0)
      expect(frame(fresh, 9)).toEqual(forward[9 * FPS])
    })

    it('여러 줄 내려가도 화면에 걸친 선분은 하나도 빼지 않고 그린다', () => {
      const many: VisualizerScene = { ...long, notes: Array.from({ length: 200 }, (_, index): [number, number, number] => [1 + index * 0.3, 1.28 + index * 0.3, 60 + (index * 5) % 12]) }
      const [deep] = livePainters(many, 'trail', 'off', 0) as Trail[]
      const page = deep.pages[0]
      expect(page.rows.length).toBeGreaterThan(6)
      for (const moment of Array.from({ length: 58 * FPS }, (_, index) => 2 + index / FPS)) {
        const camera = deep.camera(page, moment)
        const seen = (y: number) => y > top + 26 && y < bottom + 4
        const expected = page.segments.filter((segment) => {
          if (segment.appear > moment) return false
          return seen(deep.screen(camera, [segment.line[0], segment.line[1]])[1]) || seen(deep.screen(camera, [segment.line[2], segment.line[3]])[1])
        }).length
        const calls = frame(deep, moment)
        const main = calls.map((call) => call[0] === 'set' && call[1] === 'lineWidth' && call[2] === 2.4).lastIndexOf(true)
        const drawn = calls.slice(main).filter((call) => call[0] === 'lineTo' || call[0] === 'quadraticCurveTo').length
        expect([moment, drawn]).toEqual([moment, expected])
      }
    })

    it('최근에 그린 선에만 글로우가 깔리고 시간이 지나면 사라진다', () => {
      const glows = (moment: number) => {
        const calls = frame(painter, moment)
        const main = calls.map((call) => call[0] === 'set' && call[1] === 'lineWidth' && call[2] === 2.4).lastIndexOf(true)
        return calls.slice(0, main).filter((call) => call[0] === 'stroke').length
      }
      expect(glows(5)).toBeGreaterThan(0)
      expect(glows(5)).toBeLessThan(2 * painter.pages[0].segments.filter((segment) => segment.appear <= 5).length)
      expect(glows(12.3)).toBe(0)
    })

    it('카메라가 머리를 따라 내려가 머리는 늘 칸 안에 있다', () => {
      for (let moment = 1; moment < 11; moment += 1 / FPS) {
        const page = painter.page(moment)
        const head = page && painter.head(page, moment)
        if (!page || !head) continue
        const [x, y] = painter.screen(painter.camera(page, moment), head)
        expect(x).toBeLessThanOrEqual(right)
        expect(y).toBeGreaterThan(top + 34)
        expect(y).toBeLessThan(bottom - 30)
      }
      const page = painter.pages[0]
      expect(painter.camera(page, 9)).toBeGreaterThan(painter.camera(page, 1))
    })

    it('지금 음 이름은 진하게, 바로 앞 음 몇 개 이름은 연하게 찍는다', () => {
      const { context, calls } = recorder()
      painter.paint(context, look, 1 + 4 * 0.6 + 0.3)
      const drawn = calls.filter((call) => call[0] === 'fillText').map((call) => call[1])
      expect(drawn).toEqual(expect.arrayContaining(['G4', 'F4', 'E4', 'D4', 'C4']))
      const fills = calls.reduce<{ fill: unknown; texts: [unknown, unknown][] }>((state, call) => {
        if (call[0] === 'set' && call[1] === 'fillStyle') state.fill = call[2]
        if (call[0] === 'fillText') state.texts.push([call[1], state.fill])
        return state
      }, { fill: null, texts: [] }).texts
      const alpha = (name: string) => Number(String(fills.find(([body]) => body === name)?.[1]).slice(0, -1).split(',')[3])
      expect(alpha('G4')).toBe(1)
      expect(alpha('F4')).toBeLessThan(1)
      expect(alpha('E4')).toBeLessThan(alpha('F4'))
    })
  })
})
