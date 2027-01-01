import { expect, it } from 'vitest'
import { paintPitchBars } from '@/features/practice/paintPitchBars'
import type { ScoreSession } from '@/features/practice/scoring/scoreSession'

const session = { score: { notes: [{ start: 0, end: 1, midi: 60 }, { start: 3, end: 4, midi: 64 }], results: [{ heard: 10, hit: 0, rhythm: null }] }, trail: { points: [] } } as unknown as ScoreSession

function paint(square: boolean) {
  const corners: number[] = []
  const caps: string[] = []
  const context = new Proxy({}, {
    get: (_target, name) => name === 'roundRect' ? (...args: number[]) => { corners.push(args[4]) } : () => {},
    set: (_target, name, value: string) => { if (name === 'lineCap') caps.push(value); return true }
  }) as CanvasRenderingContext2D
  paintPitchBars(context, 800, 120, session, 2, { coming: 'a', now: 'b', sung: 'c', hit: 'd', miss: 'e', square })
  return { corners, caps }
}

it('TUI에서는 음정 막대와 선 끝이 네모, 기본 테마에서는 둥글다', () => {
  const tui = paint(true)
  expect(tui.corners).toEqual([0, 0]); expect(tui.caps).toEqual(['butt'])
  const plain = paint(false)
  expect(plain.corners).toHaveLength(2); expect(Math.min(...plain.corners)).toBeGreaterThan(0); expect(plain.caps).toEqual(['round'])
})

it('맞닿은 같은 높이의 음은 2px 띄워 그리고, 아주 짧은 음도 4px는 남긴다', () => {
  const bars = (notes: { start: number; end: number; midi: number }[]) => {
    const drawn: { left: number; right: number }[] = []
    const context = new Proxy({}, { get: (_target, name) => name === 'roundRect' ? (left: number, _top: number, wide: number) => { drawn.push({ left, right: left + wide }) } : () => {}, set: () => true }) as CanvasRenderingContext2D
    paintPitchBars(context, 800, 120, { score: { notes, results: notes.map(() => ({ heard: 10, hit: 0, rhythm: null })) }, trail: { points: [] } } as unknown as ScoreSession, 0, { coming: 'a', now: 'b', sung: 'c', hit: 'd', miss: 'e', square: true })
    return drawn
  }
  const [first, second] = bars([{ start: 0, end: 1, midi: 60 }, { start: 1, end: 2, midi: 60 }])
  expect(second.left - first.right).toBeCloseTo(2)
  const [other, higher] = bars([{ start: 0, end: 1, midi: 60 }, { start: 1, end: 2, midi: 61 }])
  expect(higher.left - other.right).toBeCloseTo(1)
  const [tiny] = bars([{ start: 0, end: 0.03, midi: 60 }, { start: 0.03, end: 1, midi: 60 }])
  expect(tiny.right - tiny.left).toBeCloseTo(4)
})
