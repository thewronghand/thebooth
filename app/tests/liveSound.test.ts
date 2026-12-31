import { describe, expect, it } from 'vitest'
import { livePainters, lookOf, type SplitViews } from '@/features/editor/live/live'
import { Radar } from '@/features/editor/live/radar'
import { Rhythm } from '@/features/editor/live/rhythm'
import { tempo } from '@/features/editor/live/scene'
import { Ring } from '@/features/editor/live/ring'
import { REST_STRENGTH, paintFrame, shotsAt } from '@/features/editor/live/slot'
import { Bands, Beats, Wave, decodeSound, tempoOf } from '@/features/editor/live/sound'
import { Spectrum } from '@/features/editor/live/spectrum'
import type { VisualizerScene, VisualizerStyle } from '@/lib/api'
import { LOOK, SONG, recorder } from './fixtures/liveCalls'
import { soundOf } from './fixtures/liveSound'

const SOUND = soundOf(30)
const VIEWS = ['ring', 'spectrum', 'ridge', 'wave'] as const
const packed = (values: readonly number[]) => btoa(String.fromCharCode(...values))

describe('반주에서 잰 값', () => {
  it('서버가 보낸 글을 값으로 풀고, 없는 값은 비워 둔다', () => {
    const sound = decodeSound({ both: { bands: { rate: 30, count: 2, data: packed([0, 255, 255, 0]) }, wave: { rate: 2000, data: packed([0, 255]) } }, beats: { at: [0, 0.5], first_bar: 1 } })
    expect([...sound!.bands!.values]).toEqual([0, 255, 255, 0])
    expect([new Wave(sound).sample(0), new Wave(sound).sample(1), new Wave(sound).sample(9)]).toEqual([-1, 1, 0])
    expect(sound!.beats).toEqual({ at: [0, 0.5], firstBar: 1 })
    expect(decodeSound(undefined)).toBeUndefined()
  })

  it('음높이별 세기는 앞뒤 순간과 옆 높이 사이를 잇는다', () => {
    const bands = new Bands(decodeSound({ both: { bands: { rate: 10, count: 2, data: packed([0, 255, 255, 0]) } } }))
    expect([bands.at(0, 0), bands.at(0.05, 0), bands.at(0.1, 0)]).toEqual([0, 0.5, 1])
    expect(bands.curve(0, 0.5)).toBeCloseTo(0.5)
    expect([bands.at(-1, 1), bands.at(9, 1), new Bands().curve(3, 0.4)]).toEqual([0, 0, 0])
  })

  it('마디는 찾은 박을 네 개씩 묶고, 못 갖춘 첫 마디를 1마디로 센다', () => {
    const beats = new Beats([], { beats: { at: [0, 0.5, 1, 1.5, 2, 2.6], firstBar: 1 } })
    expect(new Beats([], { beats: { at: [0, 0.58, 1.15, 1.73, 2.31, 4], firstBar: 0 } }).bpm).toBe(104)
    expect(beats.bpm).toBe(120)
    expect([beats.bar(0), beats.bar(0.5), beats.bar(2.3), beats.bar(3.2)]).toEqual([0.75, 1, 1.875, 2.3])
    const alone = new Beats([])
    expect([alone.bpm, alone.bar(1), alone.bar(-1)]).toEqual([120, 0.5, 0])
  })

  it('Beat Ring과 함께 보이는 Radar와 Rhythm도 같은 빠르기를 쓴다', () => {
    const sound = { beats: { at: [0, 0.75, 1.5, 2.25], firstBar: 0 } }
    expect([tempoOf({ ...SONG, sound }), tempoOf(SONG)]).toEqual([80, tempo(SONG.notes)])
    for (const [Painter, size] of [[Radar, 260], [Rhythm, 900]] as const) {
      const calls = recorder()
      new Painter({ ...SONG, sound }, [0, 0, size, 260]).paint(calls.context, LOOK, SONG.notes[2].start + 0.1)
      expect(JSON.stringify(calls)).toContain('80 BPM')
    }
  })

  it('파형은 어느 순간이든 0을 지나 올라가는 곳에서 시작한다', () => {
    const wave = new Wave(SOUND)
    for (const moment of [1, 1.013, 2.5071]) {
      const start = wave.steadyStart(moment)
      expect(wave.sample(start - 1)).toBeLessThan(0)
      expect(wave.sample(start)).toBeGreaterThanOrEqual(0)
      expect(moment * wave.rate - start).toBeLessThan(51)
    }
  })

  it('막대 위 표시는 막대보다 낮지 않고, 소리가 멎으면 서서히 내려온다', () => {
    const values = new Uint8Array(32 * 60)
    values.fill(255, 0, 32)
    const spectrum = new Spectrum({ ...SONG, sound: { bands: { rate: 30, count: 32, values } } }, [0, 0, 300, 200])
    const peaks = [0, 0.1, 0.3, 0.6, 1.5].map((moment) => spectrum.peak(moment, 3))
    expect(peaks[0]).toBe(1)
    expect(peaks[1]).toBe(1)
    expect(peaks[2]).toBeGreaterThan(peaks[3])
    expect(peaks[3]).toBeGreaterThan(0)
    expect(peaks[4]).toBe(0)
  })
})

describe('칸마다 따라갈 소리', () => {
  const part = (level: number) => ({ bands: { rate: 30, count: 1, data: packed(Array.from({ length: 300 }, () => level)) } })
  const scene: VisualizerScene = { notes: [[0, 9, 60]], levels: [], level_rate: 20, shade: [], boxes: { square: [0, 0, 300, 300], wide: [0, 0, 1, 1], second: [300, 0, 600, 300] }, sound: { vocals: part(255), mr: part(0), both: part(128) } }
  const drawn = (sources?: SplitViews['sources']) => livePainters(scene, 'spectrum', 'off', 0, 'smooth', { second: 'spectrum', sources }).map((painter) => (painter as Spectrum).peak(1, 0))

  it('고른 소리에서 잰 값으로 그리고, 고르지 않은 칸은 보컬과 MR을 함께 따라간다', () => {
    expect(drawn({ square: 'vocals', second: 'mr' })).toEqual([1, 0])
    const [first, second] = drawn()
    expect(first).toBe(second)
    expect(first).toBeGreaterThan(0)
    expect(first).toBeLessThan(1)
    expect(drawn({ second: 'vocals' })).toEqual([first, 1])
  })
})

describe('소리를 그리는 네 그림', () => {
  const calls = (view: typeof VIEWS[number], moment: number, sound = SOUND) => {
    const recorded = recorder()
    const scene = { ...SONG, sound }
    const data = { notes: [], levels: [], level_rate: 20, shade: [], boxes: { square: [0, 0, 300, 300], wide: [0, 0, 1, 1] } } as VisualizerScene
    const [painter] = livePainters({ ...data, notes: scene.notes.map(({ start, end, midi }) => [start, end, midi]) }, view, 'off', 0)
    painter.paint(recorded.context, LOOK, moment)
    return recorded.calls
  }

  it.each(VIEWS)('%s: 소리를 재지 못한 곡도 그리고, 고른 칸에 놓인다', (view) => {
    expect(calls(view, 3).length).toBeGreaterThan(10)
  })

  it('노래가 쉬는 동안 보컬만 따라가는 칸은 흐려지고, 반주도 따라가는 칸은 그대로다', () => {
    const boxes = { square: [0, 0, 300, 300], wide: [0, 0, 1, 1], second: [300, 0, 600, 300], third: [600, 0, 706, 170], fourth: [600, 200, 706, 370], fifth: [600, 400, 706, 570] } as VisualizerScene['boxes']
    const scene: VisualizerScene = { notes: [[20, 21, 60]], levels: [], level_rate: 20, shade: [], boxes }
    const split = { second: 'ring', third: 'wave', fourth: 'ridge', fifth: 'spectrum' } as const
    const painters = livePainters(scene, 'graph', 'off', 0, 'smooth', split)
    expect(painters.map(({ box }) => box)).toEqual([boxes.square, boxes.second, boxes.third, boxes.fourth, boxes.fifth])
    const { context, calls: made } = recorder()
    paintFrame(context, painters, lookOf(scene, 90, 'smooth'), 5, 1, () => null)
    expect(made.filter(([name]) => name === 'stroke').length).toBeGreaterThan(16)
    const strengths = (source: 'vocals' | 'mr' | 'both', moment: number, style: VisualizerStyle = 'smooth') =>
      livePainters(scene, 'string', 'off', 0, style, { ...split, sources: { square: source, third: source, fourth: source, fifth: source } }).map((painter) => shotsAt(painter, moment)[0].strength)
    for (const style of ['smooth', 'dots'] as const) {
      expect(strengths('vocals', 5, style)).toEqual([REST_STRENGTH, 1, REST_STRENGTH, REST_STRENGTH, REST_STRENGTH])
      expect(strengths('vocals', 20.5, style)).toEqual([1, 1, 1, 1, 1])
      expect(strengths('mr', 5, style)).toEqual([1, 1, 1, 1, 1])
      expect(strengths('both', 5, style)).toEqual([1, 1, 1, 1, 1])
    }
    const dots = livePainters(scene, 'graph', 'off', 0, 'dots', split)
    expect(dots.map(({ steady }) => steady)).toEqual([false, true, true, true, true])
  })

  it('원형 박자 계기는 지금 마디 번호와 빠르기를 적고, 부른 음만 진하게 그린다', () => {
    const ring = new Ring({ notes: [{ start: 0.1, end: 0.4, midi: 60 }, { start: 1.6, end: 1.9, midi: 64 }], levels: [], levelRate: 20, sound: { beats: { at: [0, 0.5, 1, 1.5, 2, 2.5], firstBar: 0 } } }, [0, 0, 300, 300])
    const texts = (moment: number) => { const { context, calls: made } = recorder(); ring.paint(context, LOOK, moment); return made.filter(([name]) => name === 'fillText').map(([, body]) => body) }
    expect(texts(1)).toEqual(['1', 'BAR', '120 BPM'])
    expect(texts(2.2)[0]).toBe('2')
    const strokes = (moment: number) => { const { context, calls: made } = recorder(); ring.paint(context, LOOK, moment); return made.filter(([name]) => name === 'stroke').length }
    expect(strokes(1)).toBe(strokes(0.05) + 1)
  })
})
