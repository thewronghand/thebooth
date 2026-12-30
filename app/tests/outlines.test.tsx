import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initialMonitorSettings, screenPatch } from '@/features/editor/monitorSettings'
import { OutlineCheck } from '@/features/editor/OutlineCheck'
import { outlineLock, savedOutlines, subtitlesDrawOutlines, withOutline } from '@/features/editor/outlines'
import { uprightSettings } from '@/features/editor/portraitSettings'
import { livePainters, lookOf } from '@/features/editor/live/live'
import { DotCanvas } from '@/features/editor/live/dotCanvas'
import { paintFrame } from '@/features/editor/live/slot'
import type { Song, SquareView, VisualizerScene } from '@/lib/api'
import { practiceView } from '@/phone/practiceScreenSource'
import { skipArt } from './fixtures/skipArt'
import { DOT_GLOBALS, recorder } from './fixtures/liveCalls'

const song = { source: { video: false }, background: null, export_defaults: null } as unknown as Song
const PHOTO = { filename: 'f', original_name: '바다.png', kind: 'image' as const }
const screen = { layout: 'tall', background: 'image', lyrics: true, box: false, views: { square: 'radar', wide: 'bars', second: 'trail' } } as const

describe('영역별 외곽선', () => {
  it('끈 영역은 고른 순서와 상관없이 같은 값이 되고, 그 레이아웃에 없는 칸은 저장하지 않는다', () => {
    expect(withOutline(withOutline([], 'square', false), 'background', false)).toEqual(['background', 'square'])
    expect(withOutline(['background', 'square'], 'background', true)).toEqual(['square'])
    const all = ['background', 'lyrics', 'wide', 'square', 'second', 'third', 'fourth', 'fifth', 'sixth'] as const
    expect(savedOutlines(undefined, all)).toEqual(['lyrics', 'wide', 'square'])
    expect(savedOutlines('tall', all)).toEqual(['background', 'lyrics', 'wide', 'square', 'second'])
    expect(savedOutlines('panel', all)).toEqual(all)
  })

  it('정하지 않은 곡은 모두 켜져 있고 아무것도 저장하지 않으며, 가로와 세로를 따로 담는다', () => {
    const plain = initialMonitorSettings(song)
    expect([plain.outlinesOff, plain.portrait.outlinesOff]).toEqual([[], []])
    const chosen = { ...plain, layout: 'tall' as const, outlinesOff: ['background', 'fifth'] as const }
    expect(screenPatch(plain, chosen)).toEqual({ layout: 'tall', outlines_off: ['background'] })
    expect(screenPatch(chosen, { ...chosen, layout: undefined })).toEqual({ layout: null, outlines_off: null })
    const upright = { ...plain, portrait: { ...plain.portrait, outlinesOff: ['sixth'] as const } }
    expect(screenPatch(plain, upright)).toEqual({ portrait: { outlines_off: ['sixth'] } })
    expect(uprightSettings(upright).outlinesOff).toEqual(['sixth'])
    const saved = initialMonitorSettings({ ...song, export_defaults: { outlines_off: ['wide'], portrait: { outlines_off: ['lyrics'] } } } as unknown as Song)
    expect([saved.outlinesOff, saved.portrait.outlinesOff]).toEqual([['wide'], ['lyrics']])
  })

  it('켜도 보이지 않는 외곽선은 이유와 함께 잠근다', () => {
    expect(outlineLock('background', screen)).toBeNull()
    expect(outlineLock('background', { ...screen, layout: undefined })).toBe('「전체 배경」의 배경에는 외곽선이 없습니다.')
    expect(outlineLock('background', { ...screen, layout: 'panel', background: 'solid' })).toBe('배경이 단색이면 그림 칸이 없습니다.')
    expect(outlineLock('lyrics', screen)).toBeNull()
    expect(outlineLock('lyrics', { ...screen, layout: undefined })).toBe('자막 박스를 켜면 바꿀 수 있습니다.')
    expect(outlineLock('lyrics', { ...screen, layout: undefined, box: true })).toBeNull()
    expect(outlineLock('lyrics', { ...screen, layout: undefined, box: true, lyrics: false })).toBe('화면에 나올 가사가 없습니다.')
    expect(outlineLock('lyrics', { ...screen, lyrics: false })).toBeNull()
    const off = { ...screen, views: { square: 'off', wide: 'off' } } as const
    expect(outlineLock('square', off)).toBe('이 칸의 비주얼라이저를 켜면 바꿀 수 있습니다.')
    expect(outlineLock('square', screen)).toBeNull()
    expect(outlineLock('square', { ...off, layout: 'duo', files: { square: PHOTO } })).toBeNull()
  })

  it('띠는 꺼 둔 칸에도 줄이 있어 잠그지 않고, 작은 두 칸이 모두 꺼져 칸이 없을 때만 잠근다', () => {
    const strip = { ...screen, layout: 'strip', views: { square: 'off', wide: 'off' } } as const
    expect((['wide', 'square', 'second'] as const).map((slot) => outlineLock(slot, strip))).toEqual([null, null, null])
    expect(outlineLock('third', strip)).not.toBeNull()
    expect(outlineLock('third', { ...strip, views: { ...strip.views, fourth: 'wave' } })).toBeNull()
  })

  it('자막이 그리는 외곽선이 하나라도 보이는지 안다', () => {
    const shown = (off: Parameters<typeof savedOutlines>[1], changes: object = {}) => subtitlesDrawOutlines({ layout: 'tall', background: 'image', lyrics: true, box: false, views: { square: 'off', wide: 'off' }, off, ...changes })
    expect([shown([]), shown(['lyrics']), shown(['lyrics', 'background'])]).toEqual([true, true, false])
    expect([shown([], { layout: undefined }), shown([], { layout: undefined, box: true }), shown(['lyrics'], { layout: undefined, box: true })]).toEqual([false, true, false])
    expect(shown([], { layout: undefined, box: true, lyrics: false })).toBe(false)
    expect(shown(['lyrics', 'background'], { layout: 'strip' })).toBe(true)
    const lines = ['lyrics', 'background', 'wide', 'square', 'second'] as const
    expect([shown(lines, { layout: 'strip' }), shown(lines, { layout: 'strip', views: { square: 'off', wide: 'off', fourth: 'wave' } })]).toEqual([false, true])
    expect(shown(['lyrics'], { layout: 'panel', background: 'solid' })).toBe(false)
    const plain = { layout: 'panel', background: 'solid' }
    expect([shown(['lyrics'], { ...plain, files: { third: PHOTO } }), shown(['lyrics', 'third'], { ...plain, files: { third: PHOTO } })]).toEqual([true, false])
    expect([shown(['lyrics'], { ...plain, files: { closeup: PHOTO } }), shown(['lyrics'], { ...plain, layout: 'cinema', files: { sixth: PHOTO } })]).toEqual([false, false])
  })

  it('체크박스 이름에 영역이 들어가고, 잠그면 체크가 풀린 채 이유를 단다', () => {
    const drawn = (lock: string | null) => renderToStaticMarkup(<OutlineCheck name="오른쪽 위" shown lock={lock} disabled={false} onChange={() => {}} />)
    expect(drawn(null)).toContain('aria-label="오른쪽 위 외곽선"')
    expect(drawn(null)).toContain('checked=""')
    expect(drawn('이유')).not.toContain('checked=""')
    expect(drawn('이유')).toMatch(/disabled=""[\s\S]*이유/)
  })

  it('연습 파일의 끈 칸을 폰 화면에 넘긴다', () => {
    const file = { notes: [], subtitles: '', themeSubtitles: {}, portrait: null, background: { kind: 'solid' }, fonts: [], resolution: '1280x720', visualizer: { square: 'radar', wide: 'bars', opacity: 60, outlinesOff: ['wide'] } } as unknown as Parameters<typeof practiceView>[0]
    expect(practiceView(file).settings.outlinesOff).toEqual(['wide'])
  })
})

describe('새 그림의 외곽선', () => {
  beforeEach(() => { for (const [name, value] of Object.entries(DOT_GLOBALS)) vi.stubGlobal(name, value); skipArt() })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it.each(['smooth', 'dots', 'rpg'] as const)('%s: 옛 그림의 칸과 같은 자리에 같은 색과 굵기로, 색조가 바뀌는 동안에도 같게 그린다', (style) => {
    const scene: VisualizerScene = { notes: [[1, 9, 60]], levels: [], level_rate: 20, shade: [[0, 'dark'], [4, 'light']], boxes: { square: [40, 448, 300, 708], wide: [316, 598, 1240, 708] } }
    const strokes = (view: SquareView, moment: number) => {
      const seen: unknown[] = []
      const dotted = vi.spyOn(DotCanvas.prototype, 'strokeRect').mockImplementation(function (this: DotCanvas, ...place) { seen.push([...place, this.strokeStyle, this.lineWidth]) })
      const { context } = recorder()
      const watched = new Proxy(context, { get: (target, key) => key === 'strokeRect' ? (...place: number[]) => { seen.push([...place, context.strokeStyle, context.lineWidth]) } : Reflect.get(target, key) as unknown, set: (target, key, value) => Reflect.set(target, key, value) })
      paintFrame(watched, livePainters(scene, view, 'off', 0, style), lookOf(scene, 60, style), moment, 1, () => ({ context: recorder().context, image: {} as CanvasImageSource }))
      dotted.mockRestore()
      return seen.filter((call) => JSON.stringify(call).startsWith('[40.5,448.5,259,259'))
    }
    for (const moment of [3, 4.2, 6]) {
      expect(strokes('string', moment)).toHaveLength(1)
      expect(strokes('string', moment)).toEqual(strokes('radar', moment))
    }
  })
})
