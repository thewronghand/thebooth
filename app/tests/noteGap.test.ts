import { expect, it } from 'vitest'
import { monotype } from '@/features/editor/live/art/keys'
import { listeningScore } from '@/features/editor/live/art/notes'
import { rhythmScore } from '@/features/editor/live/art/scenes'
import { Stage } from '@/features/editor/live/art/stage'
import { Track, type TrackData } from '@/features/editor/live/art/track'
import { Bars } from '@/features/editor/live/bars'
import { dividedEnd, repeatStart, repeatStarts } from '@/features/editor/live/noteGap'
import type { Scene } from '@/features/editor/live/scene'
import { noteBars } from '@/features/editor/noteLogic'
import type { VocalNote } from '@/lib/api'
import { recorder } from './fixtures/liveCalls'

it('바로 뒤 음이 같은 높이일 때만 그 시작을 알려주고, 겹친 음은 나누지 않는다', () => {
  expect(repeatStart([0, 1, 60], [1, 2, 60])).toBe(1)
  expect(repeatStart([0, 1, 60], [1, 2, 61])).toBe(Infinity)
  expect(repeatStart([0, 1, 60], [0.5, 2, 60])).toBe(Infinity)
  expect(repeatStart([0, 1, 60], undefined)).toBe(Infinity)
})

it('다른 높이의 음이 사이에 섞여 있어도 같은 높이의 다음 음을 찾는다', () => {
  const tones: VocalNote[] = [[0, 1, 60], [0, 2, 48], [1, 2, 60]]
  const found = repeatStarts(tones)
  expect(tones.map((tone) => found.get(tone))).toEqual([1, Infinity, Infinity])
})

it('막대 끝은 다음 막대에서 틈만큼 물러나되 가장 짧은 길이는 지키고, 원래보다 길어지지 않는다', () => {
  expect(dividedEnd(0, 100, 100, 2, 4)).toBe(98)
  expect(dividedEnd(0, 100, 150, 2, 4)).toBe(100)
  expect(dividedEnd(0, 5, 5, 2, 4)).toBe(4)
  expect(dividedEnd(0, 3, 3, 2, 4)).toBe(3)
  expect(dividedEnd(0, 100, Infinity, 2, 4)).toBe(100)
})

it('음절 줄의 막대도 맞닿은 같은 음 사이를 2px 띄우고, 다음 음이 화면 밖이어도 같다', () => {
  const size = { width: 1000, height: 60 }
  const range: [number, number] = [55, 67]
  const widths = (notes: VocalNote[], view: [number, number] = [0, 10]) => noteBars(notes, view, range, size.width, size.height).map(({ width }) => width)
  expect(widths([[1, 2, 60], [2, 3, 60]])).toEqual([expect.closeTo(98), expect.closeTo(100)])
  expect(widths([[1, 2, 60], [2, 3, 61]])).toEqual([expect.closeTo(100), expect.closeTo(100)])
  expect(widths([[1, 2, 60], [2, 3, 60]], [0, 2])).toEqual([expect.closeTo(498)])
})

it('비주얼라이저의 흐르는 막대는 맞닿은 같은 음 사이만 넓게 띄운다', () => {
  const widths = (midi: number) => {
    const scene = { notes: [{ start: 0, end: 1, midi: 60 }, { start: 1, end: 2, midi }] } as unknown as Scene
    return (new Bars(scene, [0, 0, 600, 200]) as unknown as { bars: { width: number }[] }).bars.map(({ width }) => width)
  }
  expect(widths(60)).toEqual([117.5, 119])
  expect(widths(61)).toEqual([119, 119])
})

it.each([
  ['Rhythm Score', rhythmScore, 'lineTo'],
  ['Listening Score', listeningScore, 'strokeRect'],
  ['Monotype', monotype, 'lineTo']
] as const)('%s도 맞닿은 같은 음 사이만 띄운다', (_name, drawing, method) => {
  const draw = (midi: number) => {
    const { context, calls } = recorder()
    const canvas = Object.assign(context, { ellipse: () => {}, closePath: () => {}, rotate: () => {}, scale: () => {}, setLineDash: () => {}, createLinearGradient: () => ({ addColorStop: () => {} }) })
    const track = new Track({ notes: [[1, 2, 60], [2, 3, midi], [4, 5, 72]], hits: [], beats: Array.from({ length: 40 }, (_, index) => index / 2), firstBar: 0, words: [], bands: new Uint8Array(480), rate: 30, count: 48, duration: 20 } as unknown as TrackData)
    drawing(track)(new Stage(canvas as unknown as ConstructorParameters<typeof Stage>[0], 600, 200, { ground: '#000000', ink: '#ffffff', hues: ['#ff0000', '#00ff00'] } as unknown as ConstructorParameters<typeof Stage>[3], { scale: 1, glow: 0, dots: false }), 4.5)
    return calls.filter(([name]) => name === method)
  }
  const [same, other] = [draw(60), draw(61)]
  expect(same.flat().every((value) => typeof value !== 'number' || Number.isFinite(value))).toBe(true)
  const at = same.findIndex((call, index) => JSON.stringify(call) !== JSON.stringify(other[index]))
  const [near, far] = [same[at], other[at]].map((call) => call.slice(1) as number[])
  expect(near[1]).toBeCloseTo(far[1])
  const across = method === 'strokeRect' ? 2 : 0
  expect(Math.abs(near[across] - far[across])).toBeGreaterThan(0.5)
})
