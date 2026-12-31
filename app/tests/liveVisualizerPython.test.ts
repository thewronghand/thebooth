import { describe, expect, it, vi } from 'vitest'
import type { VisualizerScene } from '@/lib/api'
import { livePainters } from '@/features/editor/live/live'
import { color, panelTransparency, textColor, type Caption, type Look, type Surface } from '@/features/editor/live/look'
import { GRID, HALO, INK, LABEL, NOW, SUNG, UPCOMING, faded, type Paints } from '@/features/editor/live/palette'
import { Radar } from '@/features/editor/live/radar'
import { LINGER_SECONDS, Timeline, held, pythonFixed, roundHalfEven, smoothed, tempo, type Scene, type ShadeChange } from '@/features/editor/live/scene'
import { REST_STRENGTH, paintFrame } from '@/features/editor/live/slot'
import fixture from './fixtures/radarPython.json'

type Drawn = [number, number, number, string, number, boolean, number[]]
const drawn = vi.hoisted(() => ({ texts: [] as Drawn[] }))

vi.mock('@/features/editor/live/look', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/editor/live/look')>()
  const anchors = { left: 4, center: 5, right: 6 } as const
  return {
    ...actual,
    text: (_: Surface, look: Look, at: readonly [number, number], { size, paints, body, anchor = 'left', bold = false }: Caption, moment: number) => {
      drawn.texts.push([at[0], at[1], size, body, anchors[anchor], bold, argb(actual.textColor(look, paints, moment))])
    }
  }
})

function argb(css: string): number[] {
  const [red, green, blue, alpha] = css.slice(5, -1).split(',').map(Number)
  return [Math.round(alpha * 255), red, green, blue]
}

const data = fixture.scene as VisualizerScene
const look: Look = { shade: data.shade as ShadeChange[], opacity: fixture.opacity }
const painter = livePainters(data, 'radar', 'off', 0)[0] as Radar
const notes = data.notes.map(([start, end, midi]) => ({ start, end, midi }))
const scene: Scene = { notes, levels: data.levels, levelRate: data.level_rate }
const palettes = fixture.palettes as unknown as Record<string, Paints>

function silent(): { context: Surface; alphas: number[] } {
  const alphas: number[] = []
  const target: Record<string, unknown> = {}
  const context = new Proxy(target, {
    get: (object, key: string) => key in object ? object[key] : () => undefined,
    set: (object, key: string, value: unknown) => { if (key === 'globalAlpha') alphas.push(value as number); object[key] = value; return true }
  })
  return { context: context as unknown as Surface, alphas }
}

describe('실시간 레이더는 예전 처리 엔진(Python) 레이더에서 떠 둔 값과 같다', () => {
  it('음 자리·읽음값 자리·음량 막대·빠르기', () => {
    for (const [midi, x, y] of fixture.points) {
      const [px, py] = painter.point(midi)
      expect(px).toBeCloseTo(x, 9); expect(py).toBeCloseTo(y, 9)
    }
    fixture.readouts.forEach(([x, y], index) => expect(painter.readout(index)).toEqual([x, y]))
    const levels = smoothed(scene, painter.spans)
    expect(levels).toHaveLength(fixture.smoothed.length)
    fixture.smoothed.forEach((value, index) => expect(levels[index]).toBeCloseTo(value, 12))
    expect(tempo(notes)).toBe(fixture.tempo)
  })

  it('프레임마다 켜진 음·멈춘 바늘 자리·빠르기 글·칸 투명도', () => {
    const timeline = new Timeline(held(notes, LINGER_SECONDS))
    for (const frame of fixture.frames) {
      expect(timeline.position(frame.moment)).toBe(frame.position)
      if (frame.position !== null && frame.needle && frame.moment - timeline.entries[frame.position].start >= 0.5) {
        const [x, y] = painter.needle(frame.moment, frame.position)
        expect(x).toBeCloseTo(frame.needle[0], 9); expect(y).toBeCloseTo(frame.needle[1], 9)
      }
      if (frame.position !== null && frame.pace) {
        expect(painter.pace(timeline.entries[frame.position].start)).toBe(frame.pace)
      }
      const { context, alphas } = silent()
      paintFrame(context, [painter], look, frame.moment, 1, () => null)
      const expected = frame.fade < 1 ? [roundHalfEven((REST_STRENGTH + (1 - REST_STRENGTH) * frame.fade) * 255) / 255] : []
      expect(alphas).toEqual(expected)
    }
  })

  it('글자 내용·자리·크기·기준점·굵기·색', () => {
    for (const { moment, texts } of fixture.texts) {
      drawn.texts = []
      painter.paint(silent().context, look, moment)
      expect(drawn.texts.map(([x, y, ...rest]) => [Number(x.toFixed(6)), Number(y.toFixed(6)), ...rest]))
        .toEqual(texts.map(([x, y, ...rest]) => [Number((x as number).toFixed(6)), Number((y as number).toFixed(6)), ...rest]))
    }
  })

  it('바탕이 바뀌는 동안의 색과 칸 바탕 투명도', () => {
    for (const [name, moment, seconds, expected] of fixture.colors as [string, number, number, number[]][]) {
      expect([name, moment, seconds, argb(color(look, palettes[name], moment, seconds))]).toEqual([name, moment, seconds, expected])
    }
    expect(palettes.grid).toEqual(faded(GRID, 0xD0)); expect(palettes.upcoming).toEqual(faded(UPCOMING, 0x90)); expect(palettes.label).toEqual(faded(LABEL, 0x40))
    expect([palettes.now, palettes.sung, palettes.ink, palettes.halo]).toEqual([NOW, SUNG, INK, HALO])
    expect(textColor(look, INK, 6)).toBe(color(look, INK, 6, 0.16))
    for (const [opacity, expected] of fixture.panel_transparency) expect(panelTransparency(opacity)).toBe(expected)
  })

  it('반올림과 소수 한 자리 글은 Python round()·형식 지정과 같다', () => {
    for (const [value, expected] of fixture.fixed as [number, string][]) expect([value, pythonFixed(value, 1)]).toEqual([value, expected])
    for (const [value, expected] of fixture.rounded) expect([value, roundHalfEven(value)]).toEqual([value, expected])
  })
})
