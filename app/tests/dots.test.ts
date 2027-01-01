import { afterEach, describe, expect, it, vi } from 'vitest'
import { livePainters, lookOf } from '@/features/editor/live/live'
import { CELL, DotCanvas } from '@/features/editor/live/dotCanvas'
import { dotFont, hasGlyph } from '@/features/editor/live/dotFont'
import { Dots, steppedMoment } from '@/features/editor/live/dots'
import { color, type Context, type Look, type Surface } from '@/features/editor/live/look'
import * as palette from '@/features/editor/live/palette'
import type { Paints, Tone } from '@/features/editor/live/palette'
import { paintFrame } from '@/features/editor/live/slot'
import type { VisualizerScene, VisualizerStyle } from '@/lib/api'

const RED = 'rgba(255,0,0,1)'
const scene: VisualizerScene = {
  notes: [[1, 1.5, 60], [1.6, 2.2, 64], [2.3, 3, 67], [3.1, 3.6, 65], [3.7, 4.5, 62], [4.6, 5, 75], [10, 11, 72]],
  levels: Array.from({ length: 300 }, (_, index) => (index % 10) / 10),
  level_rate: 20,
  shade: [[0, 'dark'], [3, 'light']],
  boxes: { square: [40, 448, 300, 708], wide: [316, 598, 1240, 708] }
}
const look: Look = { shade: scene.shade, opacity: 60 }
const { CRAFTS, RPG, TERMINAL } = palette
const painted = (hex: string, alpha: number) => `rgba(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(',')},${alpha})`
const SQUARES = ['radar', 'graph', 'trail'] as const
const WIDES = ['bars', 'heat', 'rhythm'] as const

function lit(canvas: DotCanvas): string[] {
  return Array.from({ length: canvas.height }, (_, y) => Array.from({ length: canvas.width }, (_, x) => canvas.pixels[(y * canvas.width + x) * 4 + 3] > 0 ? '#' : '.').join(''))
}

function drawn(width: number, height: number, paint: (canvas: DotCanvas) => void): string[] {
  const canvas = new DotCanvas([10, 20, 10 + width * CELL, 20 + height * CELL])
  canvas.fillStyle = RED
  canvas.strokeStyle = RED
  paint(canvas)
  return lit(canvas)
}

afterEach(() => { vi.unstubAllGlobals() })

describe('도트 그림판', () => {
  it('사각형은 가장 가까운 칸에 맞추고, 얇아도 한 칸은 그린다', () => {
    expect(drawn(5, 4, (canvas) => { canvas.fillRect(12.4, 22.2, 4.3, 0.3) })).toEqual(['.....', '.##..', '.....', '.....'])
  })

  it('알약 모양은 세 칸 높이를 지키고 모서리를 깎는다', () => {
    expect(drawn(6, 4, (canvas) => { canvas.beginPath(); canvas.roundRect(10, 20, 12, 4); canvas.fill() })).toEqual(['.####.', '######', '.####.', '......'])
  })

  it('자르기는 겹쳐서 좁아지고 되돌리면 풀린다', () => {
    const rows = drawn(5, 2, (canvas) => {
      canvas.save()
      canvas.beginPath(); canvas.rect(12, 20, 8, 4); canvas.clip()
      canvas.beginPath(); canvas.rect(10, 20, 6, 4); canvas.clip()
      canvas.fillRect(10, 20, 10, 2)
      canvas.restore()
      canvas.fillRect(18, 22, 2, 2)
    })
    expect(rows).toEqual(['.##..', '....#'])
  })

  it('선은 한 칸씩 이어지고 원 테두리는 속이 빈다', () => {
    expect(drawn(4, 4, (canvas) => { canvas.beginPath(); canvas.moveTo(10, 20); canvas.lineTo(17, 27); canvas.stroke() })).toEqual(['#...', '.#..', '..#.', '...#'])
    const ring = drawn(7, 7, (canvas) => { canvas.beginPath(); canvas.arc(17, 27, 6, 0, Math.PI * 2); canvas.stroke() })
    expect(ring[3]).toBe('#.....#')
    expect(ring).toEqual([...ring].reverse())
  })

  it('한 도형 안에서 겹친 칸은 한 번만 칠하고, 다른 도형끼리는 겹쳐 진해진다', () => {
    const canvas = new DotCanvas([0, 0, 4, 2])
    canvas.fillStyle = 'rgba(255,0,0,0.5)'
    canvas.beginPath(); canvas.rect(0, 0, 4, 2); canvas.rect(0, 0, 2, 2); canvas.fill()
    expect([canvas.pixels[3], canvas.pixels[7]]).toEqual([128, 128])
    canvas.fillRect(0, 0, 2, 2)
    expect(canvas.pixels[3]).toBeGreaterThan(canvas.pixels[7])
  })

  it('비주얼라이저가 쓰는 글자는 모두 도트 글꼴에 있다', () => {
    const missing = new Set<string>()
    const box = scene.boxes.square
    for (const [square, wide] of SQUARES.map((name, index) => [name, WIDES[index]] as const)) {
      for (const painter of livePainters(scene, square, wide, -48)) {
        const canvas = new DotCanvas(box)
        const check = (body: string) => { for (const letter of body) if (!hasGlyph(Number(/([\d.]+)px/.exec(canvas.font)?.[1]), letter)) missing.add(letter) }
        canvas.fillText = check
        for (let moment = 0; moment < 12; moment += 0.1) painter.paint(canvas, look, moment)
      }
    }
    expect([...missing]).toEqual([])
  })

  it('대소문자로만 다른 장음정과 단음정은 다른 모양이다', () => {
    const small = dotFont('8px monospace')
    expect(small.glyph('m')).not.toEqual(small.glyph('M'))
  })
})

describe('도트 비주얼라이저', () => {
  it('흐르는 칸은 프레임마다 칸의 배수만큼만 움직인다', () => {
    const steps = Array.from({ length: 300 }, (_, frame) => steppedMoment(frame / 30, 120) * 120 / CELL)
    steps.forEach((step, frame) => expect(step).toBeCloseTo(frame * 2, 6))
    expect(steppedMoment(1.2345, undefined)).toBe(1.2345)
  })

  it('작은 그림판에 그린 뒤 칸 자리에 또렷하게 키우고, 화면이 작으면 부드럽게 줄인다', () => {
    const puts: ImageData[] = []
    class Sheet { constructor(readonly width: number, readonly height: number) {} getContext() { return { putImageData: (data: ImageData) => { puts.push(data) } } } }
    vi.stubGlobal('OffscreenCanvas', Sheet)
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} })
    const shown: unknown[][] = []
    const target = { imageSmoothingEnabled: true, save() {}, restore() {}, drawImage(...args: unknown[]) { shown.push([target.imageSmoothingEnabled, ...args.slice(1)]) } }
    const slots = livePainters(scene, 'radar', 'bars', 0, 'dots')
    expect(slots.every((slot) => slot instanceof Dots)).toBe(true)
    paintFrame(target as unknown as Surface, slots, look, 2, 1.5, () => null)
    paintFrame(target as unknown as Surface, slots.slice(0, 1), look, 2, 0.6, () => null)
    expect(shown).toEqual([[false, 40, 448, 260, 260], [false, 316, 598, 924, 110], [true, 40, 448, 260, 260]])
    expect(puts[0].data.some((value) => value > 0)).toBe(true)
  })

  it.each([
    ['TUI', TERMINAL, 'rgba(255,176,0,0.9372549019607843)', 'rgba(143,82,0,1)'],
    ['RPG', RPG, 'rgba(255,217,59,0.9372549019607843)', 'rgba(47,73,199,1)'],
    ...Object.entries(CRAFTS).map(([name, recolor]) => [name, recolor, painted(recolor.dark['#6F97FF'], 0.9372549019607843), painted(recolor.light['#2F49D1'], 1)] as const)
  ] as const)('비주얼라이저 색은 모두 %s 색으로 바뀌고, 투명도는 그대로다', (_name, recolor, dark, light) => {
    const { SUNG } = palette
    const colors = Object.entries(palette).flatMap(([name, value]) => ['TERMINAL', 'RPG', 'CRAFTS'].includes(name) || typeof value === 'function' ? [] : [value as Paints | Readonly<Record<Tone, string>>])
    for (const tone of ['dark', 'light'] as const) {
      expect(colors.map((paint) => paint[tone]).map((paint) => typeof paint === 'string' ? paint : paint[0]).filter((value) => !(value in recolor[tone]))).toEqual([])
      const at: Look = { shade: [[0, tone]], opacity: 60 }
      expect(color({ ...at, recolor }, SUNG, 0)).toBe(tone === 'dark' ? dark : light)
      expect(color(at, SUNG, 0)).toBe(tone === 'dark' ? 'rgba(111,151,255,0.9372549019607843)' : 'rgba(47,73,209,1)')
    }
  })

  it('박스가 어두움에서 밝음으로 바뀌는 동안에도 TUI 색끼리 섞인다', () => {
    const changing: Look = { shade: [[0, 'dark'], [3, 'light']], opacity: 60, recolor: TERMINAL }
    expect(color(changing, palette.NOW, 3)).toBe('rgba(199,155,88,1)')
  })

  it('도트는 박스 바탕과 테두리도 TUI 색이다', () => {
    const puts: Uint8ClampedArray[] = []
    vi.stubGlobal('OffscreenCanvas', class { getContext() { return { putImageData: (data: { pixels: Uint8ClampedArray }) => { puts.push(data.pixels) } } } })
    vi.stubGlobal('ImageData', class { constructor(readonly pixels: Uint8ClampedArray) {} })
    const [slot] = livePainters(scene, 'radar', 'off', 0, 'dots') as Dots[]
    slot.painter.paint = () => {}
    slot.cover({ save() {}, restore() {}, drawImage() {} } as unknown as Surface, { ...look, recolor: TERMINAL }, 1, 1)
    const at = (x: number, y: number) => [...puts[0].subarray((y * 130 + x) * 4, (y * 130 + x) * 4 + 3)]
    for (const [red, , blue] of [at(0, 0), at(60, 60)]) expect(red).toBeGreaterThan(blue)
  })

  it('색은 테마를, 도트 여부는 따로 정한 값을 따르고, 정하지 않으면 기본 테마만 부드럽게 그린다', () => {
    const drawn = (style: VisualizerStyle, dots?: boolean) => {
      const [slot] = livePainters(scene, 'radar', 'off', 0, style, { dots })
      const given = lookOf(scene, 60, style)
      const painter = slot instanceof Dots ? slot.painter : slot
      const seen: unknown[] = []
      const target = { save() {}, restore() {}, drawImage() {} } as unknown as Surface
      painter.paint = (_, { recolor }) => { seen.push(recolor) }
      vi.stubGlobal('OffscreenCanvas', class { getContext() { return { putImageData() {} } } })
      vi.stubGlobal('ImageData', class {})
      if (slot.cover) slot.cover(target, given, 2, 1)
      else slot.paint(target, given, 2)
      return [slot instanceof Dots, ...seen]
    }
    for (const [style, recolor] of [['smooth', undefined], ['dots', TERMINAL], ['rpg', RPG]] as const) {
      expect(drawn(style)).toEqual([style !== 'smooth', recolor])
      expect(drawn(style, true)).toEqual([true, recolor])
      expect(drawn(style, false)).toEqual([false, recolor])
    }
  })

  it('레이더 음량 막대는 칸을 잘라 그리지 않는다', () => {
    const [slot] = livePainters(scene, 'radar', 'off', 0, 'dots') as Dots[]
    const clips: number[] = []
    const canvas = new DotCanvas(slot.box)
    const rect = canvas.rect.bind(canvas)
    canvas.rect = (x, y, width, height) => { clips.push(y); rect(x, y, width, height) }
    for (let moment = 1; moment < 4; moment += 0.05) slot.painter.paint(canvas satisfies Context, look, moment)
    expect(clips.length).toBeGreaterThan(10)
    expect(clips.every((top) => (scene.boxes.square[1] + 184 - top) % 10 === 0)).toBe(true)
  })
})
