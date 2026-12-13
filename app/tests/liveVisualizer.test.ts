import { describe, expect, it } from 'vitest'
import type { VisualizerScene } from '@/lib/api'
import { drawnLive, livePainters } from '@/features/editor/live/live'
import { color, type Context, type Look } from '@/features/editor/live/look'
import { INK } from '@/features/editor/live/palette'
import { Radar } from '@/features/editor/live/radar'
import { FPS, LINGER_SECONDS, held, type Held } from '@/features/editor/live/scene'
import { paintFrame, type FadeLayer } from '@/features/editor/live/slot'

type Call = readonly [string, ...unknown[]]

function recorder(): { context: Context; calls: Call[] } {
  const calls: Call[] = []
  const state: Record<string, unknown> = { font: '10px sans-serif' }
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]) }
  const methods = ['save', 'restore', 'beginPath', 'rect', 'clip', 'fillRect', 'strokeRect', 'clearRect', 'moveTo', 'lineTo', 'arc', 'stroke', 'fill', 'fillText', 'strokeText', 'setTransform', 'translate', 'scale', 'drawImage']
  const target: Record<string, unknown> = Object.fromEntries(methods.map((name) => [name, record(name)]))
  target.measureText = (body: string) => ({ width: body.length * 7, fontBoundingBoxAscent: 9, fontBoundingBoxDescent: 3 })
  const context = new Proxy(target, {
    get: (object, key: string) => key in object ? object[key] : state[key],
    set: (_, key: string, value: unknown) => { state[key] = value; calls.push(['set', key, value]); return true }
  })
  return { context: context as unknown as Context, calls }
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

function frame(painter: Radar, moment: number): Call[] {
  const { context, calls } = recorder()
  paintFrame(context, [painter], look, moment, 1, fakeLayer)
  return calls
}

function texts(calls: Call[]): unknown[] {
  return calls.filter((call) => call[0] === 'fillText').map((call) => call[1])
}

describe('실시간 비주얼라이저', () => {
  it('고른 칸이 모두 앱에서 그릴 수 있는 스타일일 때만 실시간으로 그린다', () => {
    expect(drawnLive('radar', 'off')).toBe(true)
    expect(drawnLive('radar', 'bars')).toBe(false)
    expect(drawnLive('graph', 'off')).toBe(false)
    expect(drawnLive('off', 'heat')).toBe(false)
    expect(drawnLive('off', 'off')).toBe(false)
  })

  it('레이더는 시각만으로 그림이 정해진다: 순서를 바꾸거나 멀리 탐색했다 돌아와도 같은 프레임', () => {
    const [painter] = livePainters(scene, 'radar', 0) as Radar[]
    const moments = Array.from({ length: 6 * FPS }, (_, index) => index / FPS)
    const forward = moments.map((moment) => frame(painter, moment))
    const backward = [...moments].reverse().map((moment) => frame(painter, moment)).reverse()
    expect(backward).toEqual(forward)
    frame(painter, 12)
    expect(frame(painter, 2)).toEqual(forward[2 * FPS])
    const [fresh] = livePainters(scene, 'radar', 0) as Radar[]
    expect(frame(fresh, 2)).toEqual(forward[2 * FPS])
  })

  it('부르는 음의 이름·주파수와 키 이동을 보이고, 음표가 없는 동안은 칸을 그리지 않는다', () => {
    const [painter] = livePainters(scene, 'radar', 0) as Radar[]
    expect(texts(frame(painter, 1.8))).toEqual(expect.arrayContaining(['E', 'E4', '329.6 Hz', '+4 · M3 ▲']))
    const [moved] = livePainters(scene, 'radar', -2) as Radar[]
    expect(texts(frame(moved, 1.8))).toEqual(expect.arrayContaining(['D4', '293.7 Hz']))
    expect(frame(painter, 7)).toEqual([])
    expect(frame(painter, 0)).toEqual([])
  })

  it('쉼 동안 다음 음이 오거나 정해진 시간이 지날 때까지 앞 음을 지금 음으로 둔다', () => {
    const notes = [{ start: 1, end: 1.5, midi: 60 }, { start: 2.5, end: 3, midi: 64 }, { start: 6, end: 6.5, midi: 67 }, { start: 6.6, end: 7, midi: 69 }]
    const spans = (entries: readonly Held[]) => entries.map(({ start, end }) => [start, end])
    expect(spans(held(notes))).toEqual([[1, 1.5], [2.5, 3], [6, 6.6], [6.6, 7]])
    expect(spans(held(notes, LINGER_SECONDS))).toEqual([[1, 2.5], [2.5, 5], [6, 6.6], [6.6, 9]])
  })

  it('레이더는 쉼 동안 앞 음의 이름과 주파수를 그대로 보인다', () => {
    const [painter] = livePainters(scene, 'radar', 0) as Radar[]
    expect(texts(frame(painter, 5.2))).toEqual(expect.arrayContaining(['D', 'D4', '293.7 Hz']))
  })

  it('들고 날 때는 칸을 따로 그려 통째로 옅게 겹친다', () => {
    const [painter] = livePainters(scene, 'radar', 0) as Radar[]
    const fading = frame(painter, 8.6)
    expect(fading.filter((call) => call[0] === 'drawImage')).toHaveLength(1)
    const alpha = fading.find((call) => call[0] === 'set' && call[1] === 'globalAlpha')?.[2]
    expect(alpha).toBeCloseTo(0.5, 1)
    expect(frame(painter, 10.5).some((call) => call[0] === 'drawImage')).toBe(false)
  })

  it('페이드 레이어가 칸보다 커도 칸 크기만큼만 잘라 칸 자리에 놓는다', () => {
    const [painter] = livePainters(scene, 'radar', 0) as Radar[]
    const image = { width: 2000, height: 1500 } as unknown as CanvasImageSource
    const { context, calls } = recorder()
    paintFrame(context, [painter], look, 8.6, 1.5, () => ({ context: recorder().context, image }))
    expect(calls.filter((call) => call[0] === 'drawImage')).toEqual([['drawImage', image, 0, 0, 390, 390, 40, 448, 260, 260]])
  })

  it('페이드 레이어를 못 만들면 칸을 바로 옅게 그린다', () => {
    const [painter] = livePainters(scene, 'radar', 0) as Radar[]
    const { context, calls } = recorder()
    paintFrame(context, [painter], look, 8.6, 1, () => null)
    expect(calls.some((call) => call[0] === 'drawImage')).toBe(false)
    expect(calls.find((call) => call[0] === 'set' && call[1] === 'globalAlpha')?.[2]).toBeCloseTo(0.5, 1)
    expect(calls.some((call) => call[0] === 'fillText')).toBe(true)
  })

  it('바탕이 바뀌는 동안 색을 섞고, 투명도 0은 불투명이다', () => {
    expect(color(look, INK, 1)).toBe('rgba(242,246,255,1)')
    expect(color(look, INK, 5)).toBe('rgba(32,36,46,1)')
    expect(color(look, INK, 3)).toBe('rgba(137,141,151,1)')
  })
})
