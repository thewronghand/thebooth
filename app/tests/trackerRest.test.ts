import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LayerBox } from '@/lib/api'
import { ArtPainter, type Tint } from '@/features/editor/live/art/artPainter'
import { CHANGE_SECONDS, type Look, type Surface } from '@/features/editor/live/look'
import type { Tone } from '@/features/editor/live/palette'
import type { Scene } from '@/features/editor/live/scene'
import { REST_STRENGTH, paintFrame } from '@/features/editor/live/slot'
import { recorder } from './fixtures/liveCalls'

const BOX: LayerBox = [40, 100, 240, 200]
const SCENE: Scene = { notes: [{ start: 2, end: 3, midi: 60 }, { start: 20, end: 21, midi: 64 }], levels: [], levelRate: 20 }
const [SUNG, FADING, RESTING, RETURNING] = [2.5, 3.1, 10, 19.7]

// 외부 제약: Node에는 Canvas가 없어, 선이 없는 곳(empty)과 있는 곳(line)의 점만 Canvas 합성 규칙대로 계산한다.
interface Dot { ground: number; ink: number }
interface Dots { empty: Dot; line: Dot }
const blank = (): Dots => ({ empty: { ground: 0, ink: 0 }, line: { ground: 0, ink: 0 } })
let inks: string[] = []

class FakeCanvas {
  dots = blank()
  constructor(readonly width: number, readonly height: number) {}
  getContext(): Surface {
    const { context } = recorder()
    const state = { globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '' }
    const kept: (typeof state)[] = []
    const put = (spot: keyof Dots, { ground, ink }: Dot) => {
      const [under, alpha] = [this.dots[spot], state.globalAlpha]
      const [over, below] = { 'source-over': [1, 1 - (ground + ink) * alpha], 'destination-over': [1 - under.ground - under.ink, 1], lighter: [1, 1] }[state.globalCompositeOperation] ?? []
      if (over === undefined) throw new Error(state.globalCompositeOperation)
      this.dots[spot] = { ground: under.ground * below + ground * alpha * over, ink: under.ink * below + ink * alpha * over }
    }
    const methods: Record<string, unknown> = {
      save: () => { kept.push({ ...state }) },
      restore: () => { Object.assign(state, kept.pop()) },
      clearRect: () => { this.dots = blank() },
      fillRect: (_x: number, _y: number, width: number) => {
        if (width === this.width) { put('empty', { ground: 1, ink: 0 }); put('line', { ground: 1, ink: 0 }); return }
        inks.push(state.fillStyle)
        put('line', { ground: 0, ink: Number(state.fillStyle.split(',')[3].slice(0, -1)) })
      },
      drawImage: ({ dots }: FakeCanvas) => { put('empty', dots.empty); put('line', dots.line) }
    }
    return new Proxy(context, {
      get: (object, key: string) => methods[key] ?? (key in state ? state[key as keyof typeof state] : object[key as keyof Surface]),
      set: (_, key: string, value) => { if (key in state) Object.assign(state, { [key]: value }); return true }
    })
  }
}

beforeEach(() => { inks = []; vi.stubGlobal('OffscreenCanvas', FakeCanvas) })
afterEach(() => { vi.unstubAllGlobals() })

interface Drawing { tint?: (tone: Tone) => Tint; dots?: boolean; shade?: Look['shade']; opacity?: number }

function drawn(moment: number, alpha: number, { tint, dots = false, shade = [[0, 'dark']], opacity = 100 }: Drawing = {}): Dots {
  const painter = new ArtPainter(SCENE, BOX, () => (stage) => { stage.bar(2, 2, 3, 3, -1, alpha) }, { style: 'smooth', dots, tint }, 'vocals')
  const target = new FakeCanvas(1, 1)
  const frame = target.getContext()
  for (const at of [moment, moment]) {
    target.dots = blank()
    paintFrame(frame, [painter], { shade, opacity, bare: [BOX] }, at, 1, () => null)
  }
  return target.dots
}

it.each([[SUNG, 1, 1], [RESTING, REST_STRENGTH, REST_STRENGTH], [RETURNING, REST_STRENGTH, 1], [FADING, REST_STRENGTH, 1]])('%s초: 배경을 누르는 정도는 그대로이고 선만 옅어진다', (moment, least, most) => {
  for (const dots of [false, true]) for (const alpha of [1, 0.4]) {
    const [plain, backed] = [drawn(moment, alpha, { dots }), drawn(moment, alpha, { dots, tint: () => ({ veil: 0.3 }) })]
    expect(plain.empty.ground).toBeCloseTo(1)
    expect(backed.empty.ground).toBeCloseTo(0.3)
    expect(backed.empty.ink).toBe(0)
    expect(backed.line.ink).toBeCloseTo(plain.line.ink)
    expect(backed.line.ground).toBeCloseTo(0.3 * (1 - backed.line.ink))
    expect(backed.line.ink).toBeGreaterThanOrEqual(alpha * least - 1e-6)
    expect(backed.line.ink).toBeLessThanOrEqual(alpha * most + 1e-6)
  }
})

it('돌아오는 중간과 들어가는 중간의 선은 쉴 때와 부를 때 사이의 세기다', () => {
  const ink = (moment: number) => drawn(moment, 1, { tint: () => ({ veil: 0.3 }) }).line.ink
  expect([SUNG, RESTING].map(ink)).toEqual([1, REST_STRENGTH])
  for (const moment of [FADING, RETURNING]) {
    expect(ink(moment)).toBeGreaterThan(REST_STRENGTH + 0.05)
    expect(ink(moment)).toBeLessThan(0.95)
  }
})

it('배경 없이 색만 고른 트래커도 쉬는 동안 같은 만큼 옅어진다', () => {
  expect(drawn(RESTING, 1, { tint: () => ({ ink: '#ff9d94' }) })).toEqual(drawn(RESTING, 1))
  expect(drawn(RESTING, 1).line).toEqual({ ground: 1 - REST_STRENGTH, ink: REST_STRENGTH })
  expect(inks).toContain('rgba(255,157,148,1.000)')
})

it.each([RESTING, RETURNING])('%s초: 멈춰 있는 동안에도 색과 누르는 정도는 영상의 지금 장면을 따른다', (moment) => {
  const scenes: Tint[] = [{ veil: 0.3, ink: '#ff0000', strike: '#00ff00' }, { veil: 0.5, ink: '#0000ff', strike: '#00ff00' }]
  let now = 0
  const painter = new ArtPainter(SCENE, BOX, () => (stage) => { stage.bar(2, 2, 3, 3, -1) }, { style: 'smooth', dots: false, tint: () => scenes[now] }, 'vocals')
  const seen = scenes.map((scene, index) => {
    now = index; inks = []
    const target = new FakeCanvas(1, 1)
    paintFrame(target.getContext(), [painter], { shade: [[0, 'dark']], opacity: 100, bare: [BOX] }, moment, 1, () => null)
    expect(target.dots.empty.ground).toBeCloseTo(scene.veil ?? 0)
    return new Set(inks)
  })
  expect(seen).toEqual([new Set(['rgba(255,0,0,1.000)']), new Set(['rgba(0,0,255,1.000)'])])
})

it.each([false, true])('밝기가 바뀌는 동안 배경을 누르는 정도와 선은 한 밝기에서 다른 밝기로 곧게 넘어간다 (도트 %s)', (dots) => {
  const [dark, light] = [0.3, 0.5]
  const tint = (tone: Tone): Tint => ({ veil: tone === 'dark' ? dark : light })
  for (const share of [0.01, 0.25, 0.5, 0.75, 0.99]) {
    const shade: Look['shade'] = [[0, 'dark'], [SUNG + CHANGE_SECONDS * (0.5 - share), 'light']]
    const { empty, line } = drawn(SUNG, 0.4, { tint, dots, shade, opacity: 60 })
    expect(empty.ground).toBeCloseTo(dark + (light - dark) * share)
    expect(empty.ink).toBe(0)
    expect(line.ink).toBeCloseTo(0.4)
    expect(line.ground).toBeCloseTo((dark + (light - dark) * share) * 0.6)
  }
})
