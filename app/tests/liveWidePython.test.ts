import { describe, expect, it, vi } from 'vitest'
import type { LayerBox, VisualizerScene } from '@/lib/api'
import { livePainters } from '@/features/editor/live/live'
import type { Context, Look } from '@/features/editor/live/look'
import type { Paints } from '@/features/editor/live/palette'
import type { ShadeChange } from '@/features/editor/live/scene'
import fixture from './fixtures/widePython.json'

type Item = (string | number | boolean | number[])[]
const drawn = vi.hoisted(() => ({ items: [] as (string | number | boolean | number[])[][] }))

vi.mock('@/features/editor/live/look', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/editor/live/look')>()
  const anchors = { left: 4, center: 5, right: 6 } as const
  return {
    ...actual,
    text: (context: Context, look: Look, at: readonly [number, number], size: number, paints: Paints, body: string, moment: number, anchor: keyof typeof anchors = 'left', bold = false) => {
      drawn.items.push(['text', at[0], at[1], size, body, anchors[anchor], bold, argb(actual.textColor(look, paints, moment))])
      context.lineWidth = 3.2
      context.lineCap = 'butt'
      context.strokeStyle = 'rgba(1,2,3,1)'
      context.fillStyle = 'rgba(4,5,6,1)'
    }
  }
})

function argb(css: string): number[] {
  if (css === '#000') return [255, 0, 0, 0]
  const [red, green, blue, alpha] = css.slice(5, -1).split(',').map(Number)
  return [Math.round(alpha * 255), red, green, blue]
}

type Shape =
  | readonly ['line', number, number, number, number]
  | readonly ['circle', number, number, number]
  | readonly ['rect' | 'pill', number, number, number, number]

const SCALE = 1.5

function recorder(): Context {
  const state: Record<string, unknown> = { shadowBlur: 0, shadowOffsetX: 0, shadowColor: 'transparent' }
  let path: Shape[] = []
  let at: readonly [number, number] = [0, 0]
  const shadowColor = () => {
    const [shadowAlpha, red, green, blue] = argb(state.shadowColor as string)
    const fillAlpha = argb(state.fillStyle as string)[0]
    return [Math.round(shadowAlpha * fillAlpha / 255), red, green, blue]
  }
  const methods: Record<string, (...args: number[]) => unknown> = {
    beginPath: () => { path = [] },
    moveTo: (x, y) => { at = [x, y] },
    lineTo: (x, y) => { path.push(['line', at[0], at[1], x, y]); at = [x, y] },
    arc: (x, y, radius) => { path.push(['circle', x, y, radius]) },
    rect: (x, y, width, height) => { path.push(['rect', x, y, width, height]) },
    roundRect: (x, y, width, height) => { path.push(['pill', x, y, width, height]) },
    fillRect: (x, y, width, height) => { drawn.items.push(['rect', x, y, width, height, argb(state.fillStyle as string)]) },
    clip: () => {
      for (const shape of path) if (shape[0] === 'rect') drawn.items.push(['clip', shape[1], shape[2], shape[1] + shape[3], shape[2] + shape[4]])
    },
    getTransform: () => ({ a: SCALE }),
    stroke: () => {
      for (const shape of path) {
        if (shape[0] === 'line') drawn.items.push([...shape, argb(state.strokeStyle as string), state.lineWidth as number, state.lineCap as string])
        else if (shape[0] === 'circle') drawn.items.push([...shape, 'stroke', argb(state.strokeStyle as string), state.lineWidth as number])
      }
    },
    fill: () => {
      const fill = argb(state.fillStyle as string)
      for (const shape of path) {
        if (shape[0] === 'circle') drawn.items.push([...shape, 'fill', fill])
        else if (shape[0] === 'rect') drawn.items.push([...shape, fill])
        else if (shape[0] === 'pill' && (state.shadowBlur as number) > 0) {
          drawn.items.push(['pill', shape[1] + (state.shadowOffsetX as number) / SCALE, shape[2], shape[3], shape[4], shadowColor(), (state.shadowBlur as number) / 2 / SCALE])
        } else if (shape[0] === 'pill') drawn.items.push([...shape, fill, 0])
      }
    }
  }
  return new Proxy(methods, {
    get: (object, key: string) => object[key] ?? (key in state ? state[key] : () => undefined),
    set: (_, key: string, value: unknown) => { state[key] = value; return true }
  }) as unknown as Context
}

function near(items: readonly Item[], digits: number): unknown[] {
  return items.map((item) => item.map((value) => typeof value === 'number' ? expect.closeTo(value, digits) : value))
}

const data = fixture.scene as unknown as VisualizerScene
const look: Look = { shade: data.shade as ShadeChange[], opacity: fixture.opacity }

describe.each(['bars', 'heat', 'rhythm'] as const)('실시간 %s는 예전 처리 엔진(Python)에서 떠 둔 것과 같게 그린다', (style) => {
  it.each(['beside', 'alone'] as const)('%s: 보이는 구간과 시각마다 같은 순서·자리·색·굵기·빛 번짐', (placement) => {
    const expected = fixture[style][placement]
    const scene = { ...data, boxes: { square: data.boxes.square, wide: expected.box as LayerBox } }
    const [painter] = livePainters(scene, 'off', style, 0)
    expect(painter.box).toEqual(expected.box)
    expect(painter.spans).toEqual(expected.spans)
    for (const { moment, items } of expected.draws) {
      drawn.items = []
      painter.paint(recorder(), look, moment)
      expect([moment, drawn.items]).toEqual([moment, near(items as Item[], 3)])
    }
  })
})
