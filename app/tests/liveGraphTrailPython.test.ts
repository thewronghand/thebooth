import { describe, expect, it, vi } from 'vitest'
import type { VisualizerScene } from '@/lib/api'
import { Graph, edgeTier, frameCount } from '@/features/editor/live/graph'
import { livePainters } from '@/features/editor/live/live'
import type { Context, Look } from '@/features/editor/live/look'
import type { Paints } from '@/features/editor/live/palette'
import type { ShadeChange } from '@/features/editor/live/scene'
import { Trail } from '@/features/editor/live/trail'
import fixture from './fixtures/graphTrailPython.json'

type Item = (string | number | boolean | number[])[]
const drawn = vi.hoisted(() => ({ items: [] as (string | number | boolean | number[])[][] }))

vi.mock('@/features/editor/live/look', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/editor/live/look')>()
  const anchors = { left: 4, center: 5, right: 6 } as const
  return {
    ...actual,
    text: (_: Context, look: Look, at: readonly [number, number], size: number, paints: Paints, body: string, moment: number, anchor: keyof typeof anchors = 'left', bold = false) => {
      drawn.items.push(['text', at[0], at[1], size, body, anchors[anchor], bold, argb(actual.textColor(look, paints, moment))])
    }
  }
})

function argb(css: string): number[] {
  const [red, green, blue, alpha] = css.slice(5, -1).split(',').map(Number)
  return [Math.round(alpha * 255), red, green, blue]
}

type Shape = readonly ['line', number, number, number, number] | readonly ['circle', number, number, number]

function recorder(): Context {
  const state: Record<string, unknown> = {}
  let path: Shape[] = []
  let at: readonly [number, number] = [0, 0]
  const methods: Record<string, (...args: number[]) => void> = {
    beginPath: () => { path = [] },
    moveTo: (x, y) => { at = [x, y] },
    lineTo: (x, y) => { path.push(['line', at[0], at[1], x, y]); at = [x, y] },
    arc: (x, y, radius) => { path.push(['circle', x, y, radius]) },
    stroke: () => {
      for (const shape of path) {
        drawn.items.push(shape[0] === 'line'
          ? [...shape, argb(state.strokeStyle as string), state.lineWidth as number, state.lineCap as string]
          : [...shape, 'stroke', argb(state.strokeStyle as string), state.lineWidth as number])
      }
    },
    fill: () => { for (const shape of path) if (shape[0] === 'circle') drawn.items.push([...shape, 'fill', argb(state.fillStyle as string)]) }
  }
  return new Proxy(methods, {
    get: (object, key: string) => object[key] ?? (key in state ? state[key] : () => undefined),
    set: (_, key: string, value: unknown) => { state[key] = value; return true }
  }) as unknown as Context
}

function near(items: readonly Item[], digits: number): unknown[] {
  return items.map((item) => item.map((value) => typeof value === 'number' ? expect.closeTo(value, digits) : value))
}

function painted(painter: Graph | Trail, moment: number): Item[] {
  drawn.items = []
  painter.paint(recorder(), look, moment)
  return drawn.items
}

const data = fixture.scene as unknown as VisualizerScene
const look: Look = { shade: data.shade as ShadeChange[], opacity: fixture.opacity }
const graph = livePainters(data, 'graph', 'off', 0)[0] as Graph
const trail = livePainters(data, 'trail', 'off', 0)[0] as Trail

describe('실시간 그래프는 예전 처리 엔진(Python) 그래프에서 떠 둔 움직임과 같게 미리 계산한다', () => {
  it('보이는 구간·프레임 수·으뜸음', () => {
    expect(graph.spans).toEqual(fixture.graph.spans)
    expect(graph.motion.frames).toBe(fixture.graph.frames)
    expect(frameCount(graph.spans)).toBe(fixture.graph.frames)
  })

  it('프레임마다 노드 순서·자리·생긴 시각·화면 배율·선 굵기 단계', () => {
    const { midis, born, nodeCounts, noteCounts, scales, positions, edges } = graph.motion
    const stride = midis.length * 2
    for (const sample of fixture.graph.samples) {
      const count = nodeCounts[sample.index]
      expect(sample.nodes.map(([midi, , , start]) => [midi, start])).toEqual(midis.slice(0, count).map((midi, node) => [midi, born[node]]))
      sample.nodes.forEach(([, x, y], node) => {
        expect(positions[sample.index * stride + node * 2]).toBeCloseTo(x, 6)
        expect(positions[sample.index * stride + node * 2 + 1]).toBeCloseTo(y, 6)
      })
      expect(scales[sample.index]).toBeCloseTo(sample.scale, 8)
      const notes = noteCounts[sample.index]
      expect(edges.filter((edge) => edge.created < notes).map((edge) => [edge.a, edge.b, edgeTier(edge, notes)])).toEqual(sample.links)
    }
  })

  it('선·노드·지금 음 표시·글자를 같은 순서·자리·색·굵기로 그린다', () => {
    for (const { moment, items } of fixture.graph.draws) {
      expect([moment, painted(graph, moment)]).toEqual([moment, near(items as Item[], 3)])
    }
  })
})

describe('실시간 멜로디 트레일은 예전 처리 엔진(Python)에서 떠 둔 길과 같게 그린다(별 위치는 뺀다)', () => {
  it('보이는 구간·페이지·선분·머리가 걷는 길', () => {
    expect(trail.spans).toEqual(fixture.trail.spans)
    expect(trail.pages.map(({ start, end, segments }) => ({ start, end, segments: segments.map(({ appear, duration, line }) => [appear, duration, line.map((value) => Number(value.toFixed(9)))]) })))
      .toEqual(fixture.trail.pages)
    expect(trail.heads.map((head) => head.map((value) => Number(value.toFixed(9))))).toEqual(fixture.trail.heads)
  })

  it('선·머리·글자를 같은 순서·자리·색·굵기로 그린다', () => {
    for (const { moment, items } of fixture.trail.draws) {
      const shapes = painted(trail, moment).filter((item) => !(item[0] === 'circle' && item[3] === 1))
      expect([moment, shapes]).toEqual([moment, near(items as Item[], 5)])
    }
  })
})
