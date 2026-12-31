import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { pickedViews, portraitPatch, portraitSettings, uprightSettings } from '@/features/editor/portraitSettings'
import { drawnSources, initialMonitorSettings, screenPatch, selectedBackground, splitLayout } from '@/features/editor/monitorSettings'
import { UPRIGHT_LAYOUTS, type UprightLayout } from '@/features/editor/uprightLayout'
import { createApi, type Song } from '@/lib/api'

const song = { source: { video: false }, background: null, export_defaults: null } as unknown as Song

describe('미리보기 화면 설정', () => {
  it.each([
    [null, false, false, 'solid'], [null, false, true, 'image'], [null, true, false, 'source'],
    [null, true, true, 'source'], ['image', true, true, 'image'], ['solid', true, true, 'solid'],
    ['source', true, true, 'source']
  ] as const)('서버와 같은 배경 기본값: %s %s %s', (choice, video, image, result) => {
    expect(selectedBackground(choice, video, image)).toBe(result)
  })
  it('없는 원본은 선택하지 않고 기본 박스는 배경에 따른다', () => {
    expect(() => selectedBackground('source', false, false)).toThrow()
    expect(() => selectedBackground('image', true, false)).toThrow()
    expect(initialMonitorSettings(song)).toMatchObject({ background: 'solid', box: false, boxOpacity: 60, resolution: '1280x720' })
    expect(initialMonitorSettings({ ...song, source: { ...song.source!, video: true } })).toMatchObject({ background: 'source', box: true })
    expect(initialMonitorSettings({ ...song, background: { filename: 'x', original_name: 'x' } })).toMatchObject({ background: 'image', box: true })
  })
  it('적용할 설정은 바뀐 것만 담고, 배경을 바꾸면 박스를 함께 담는다', () => {
    const applied = initialMonitorSettings(song)
    expect(screenPatch(applied, applied)).toEqual({})
    expect(screenPatch(applied, { ...applied, background: 'image' })).toEqual({ background: 'image', box: false })
    expect(screenPatch(applied, { ...applied, boxOpacity: 40, ruby: true, titleCard: { seconds: 7 }, squareView: 'graph' })).toEqual({ box_opacity: 40, ruby: true, title_card: { seconds: 7 }, square_view: 'graph' })
    expect(screenPatch({ ...applied, countdown: { min_gap: 5 } }, { ...applied, countdown: null })).toEqual({ countdown: null })
  })
  it('레이아웃·세 번째 칸·가사 크기는 기본으로 되돌리면 null로 지운다', () => {
    const plain = initialMonitorSettings(song)
    const tall = { ...plain, layout: 'tall' as const, secondView: 'graph' as const, lyricScale: 120 }
    expect(plain).toMatchObject({ layout: undefined, secondView: undefined, lyricScale: 100 })
    expect(screenPatch(plain, tall)).toEqual({ layout: 'tall', second_view: 'graph', lyric_scale: 120 })
    expect(screenPatch(tall, plain)).toEqual({ layout: null, second_view: null, lyric_scale: null })
    const back = { ...tall, layout: undefined }
    expect(screenPatch(tall, back)).toEqual({ layout: null, second_view: null })
    expect(screenPatch(back, tall)).toEqual({ layout: 'tall', second_view: 'graph' })
    expect(splitLayout({ layout: 'tall', background: 'solid' })).toBeUndefined()
    expect(splitLayout({ layout: 'tall', background: 'image' })).toBe('tall')
  })
  it('화면 테마와 도트는 정했을 때만 저장하고, 앱 테마대로 되돌리면 null로 지운다', () => {
    const plain = initialMonitorSettings(song)
    const chosen = initialMonitorSettings({ ...song, export_defaults: { screen_theme: 'terminal', screen_dots: false } } as unknown as Song)
    expect([plain.screenTheme, plain.screenDots, chosen.screenTheme, chosen.screenDots]).toEqual([undefined, undefined, 'terminal', false])
    expect(screenPatch(plain, chosen)).toEqual({ screen_theme: 'terminal', screen_dots: false })
    expect(screenPatch(chosen, plain)).toEqual({ screen_theme: null, screen_dots: null })
  })
  it('작은 칸은 그 칸이 있는 레이아웃에서만 저장하고, 끄거나 떠나면 null로 지운다', () => {
    const plain = initialMonitorSettings(song)
    const collage = { ...plain, layout: 'collage' as const, thirdView: 'wave' as const, fourthView: 'off' as const }
    expect(screenPatch(plain, collage)).toEqual({ layout: 'collage', third_view: 'wave' })
    expect(screenPatch(collage, { ...collage, layout: 'strip', fourthView: 'ridge' })).toEqual({ layout: 'strip', fourth_view: 'ridge' })
    expect(screenPatch(collage, { ...collage, thirdView: 'off' })).toEqual({ third_view: null })
    expect(screenPatch(collage, { ...collage, layout: 'tall' })).toEqual({ layout: 'tall', third_view: null })
    const gauge = { ...collage, layout: 'gauge' as const, secondView: 'trail' as const, fifthView: 'plexus' as const }
    expect(screenPatch(collage, gauge)).toEqual({ layout: 'gauge', second_view: 'trail', fifth_view: 'plexus' })
    expect(screenPatch(gauge, { ...gauge, layout: 'collage' })).toEqual({ layout: 'collage', fifth_view: null })
    const scene = { ...gauge, layout: 'scene' as const }
    expect(screenPatch(gauge, scene)).toEqual({ layout: 'scene', second_view: null, fifth_view: null })
    expect(screenPatch(scene, { ...scene, secondView: 'ridge' })).toEqual({})
    expect(screenPatch(scene, gauge)).toEqual({ layout: 'gauge', second_view: 'trail', fifth_view: 'plexus' })
  })
  it('따라갈 소리는 소리를 그리는 칸에서 기본과 다를 때만 저장하고, 되돌리면 null로 지운다', () => {
    const plain = initialMonitorSettings(song)
    const vocals = { ...plain, squareView: 'wave' as const, sources: { square: 'vocals' as const } }
    expect(plain.sources).toEqual({})
    expect(screenPatch(plain, vocals)).toEqual({ square_view: 'wave', square_source: 'vocals' })
    expect(screenPatch(vocals, { ...vocals, sources: { square: 'both' } })).toEqual({ square_source: null })
    expect(screenPatch(vocals, { ...vocals, squareView: 'radar' })).toEqual({ square_view: 'radar', square_source: null })
    expect(screenPatch(plain, { ...plain, sources: { square: 'mr', second: 'mr', third: 'mr' } })).toEqual({})
    const saved = { ...song, export_defaults: { square_view: 'wave', square_source: 'mr' } } as unknown as typeof song
    expect(initialMonitorSettings(saved).sources).toEqual({ square: 'mr' })
  })
  it('CSP는 지정한 두 항목만 추가하고 개발 치환도 wasm 옵션을 보존한다', () => {
    const html = readFileSync('src/renderer/index.html', 'utf8')
    const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1]
    expect(csp).toBe("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src http://127.0.0.1:*; media-src http://127.0.0.1:*; img-src 'self' data: http://127.0.0.1:*; object-src 'none'; base-uri 'none'; frame-src 'none'")
    const config = readFileSync('electron.vite.config.ts', 'utf8')
    expect(config).toContain('html.replace("script-src \'self\'", "script-src \'self\' \'unsafe-inline\'")')
    expect(csp?.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")).toContain("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'")
  })
  it('미디어 URL은 쿼리 토큰을 포함한다', () => {
    const api = createApi({ baseUrl: 'http://127.0.0.1:8765', token: 'secret' })
    expect(api.previewVideoUrl('abc')).toBe('http://127.0.0.1:8765/songs/abc/preview/video?token=secret')
    expect(api.previewBackgroundUrl('abc')).toBe('http://127.0.0.1:8765/songs/abc/preview/background?token=secret')
  })
  it('세로 화면은 가로와 따로 저장하고, 기본 구성은 저장하지 않는다', () => {
    const plain = initialMonitorSettings(song)
    expect(portraitPatch(plain.portrait)).toBeNull()
    const upright = { ...plain, portrait: { ...plain.portrait, square: 'off' as const, sixth: 'wave' as const, lyricScale: 120, boxTone: 'dark' as const, sources: { sixth: 'mr' as const, square: 'mr' as const } } }
    const portrait = { square_view: 'off', sixth_view: 'wave', sixth_source: 'mr', lyric_scale: 120, box_tone: 'dark' }
    expect(screenPatch(plain, upright)).toEqual({ portrait })
    expect(screenPatch(upright, plain)).toEqual({ portrait: null })
    expect(screenPatch(upright, { ...upright, squareView: 'radar' })).toEqual({ square_view: 'radar' })
    const saved = initialMonitorSettings({ ...song, export_defaults: { portrait } } as unknown as Song)
    expect(saved.portrait).toEqual({ ...upright.portrait, sources: { sixth: 'mr' } })
    expect([saved.squareView, saved.lyricScale]).toEqual(['off', 100])
  })
  it('세로 미리보기는 세로에서 고른 칸을 쓰고 배경과 테마는 함께 쓴다', () => {
    const draft = { ...initialMonitorSettings(song), background: 'image' as const, screenTheme: 'rpg' as const, layout: 'tall' as const, squareView: 'graph' as const, boxTone: 'dark' as const, portrait: portraitSettings({ third_view: 'off' }) }
    expect(uprightSettings(draft)).toMatchObject({ layout: 'panel', background: 'image', screenTheme: 'rpg', squareView: 'radar', thirdView: 'off', sixthView: 'spectrum', lyricScale: 100, boxTone: 'light' })
    for (const layout of UPRIGHT_LAYOUTS) expect(splitLayout({ layout, background: 'solid' })).toBe(layout)
  })
  it('세로 레이아웃을 바꾸면 고른 칸만 남고 나머지는 새 레이아웃의 처음 구성이 되며, 없는 칸의 값도 지우지 않는다', () => {
    const plain = initialMonitorSettings(song)
    const saved = { square_view: 'trail', third_view: 'off', sixth_view: 'plexus', sixth_source: 'mr', lyric_scale: 120, outlines_off: ['fifth', 'sixth'], box_tone: 'dark' } as const
    const picked = portraitSettings({ ...saved, outlines_off: [...saved.outlines_off] })
    const drawn = (layout: UprightLayout, portrait = picked) => uprightSettings({ ...plain, portrait: { ...portrait, layout } })
    const kept = { lyricScale: 120, outlinesOff: ['fifth', 'sixth'], boxTone: 'dark' }
    expect(drawn('panel')).toMatchObject({ ...kept, squareView: 'trail', wideView: 'bars', secondView: 'graph', thirdView: 'off', fourthView: 'wave', fifthView: 'vector', sixthView: 'plexus' })
    expect(drawn('cinema')).toMatchObject({ ...kept, layout: 'cinema', squareView: 'trail', wideView: 'bars', secondView: 'graph', thirdView: 'off', fourthView: 'vector', fifthView: undefined, sixthView: undefined })
    expect(drawn('poster')).toMatchObject({ ...kept, squareView: 'trail', secondView: 'graph', thirdView: 'off', fourthView: 'wave', fifthView: 'vector', sixthView: 'plexus' })
    expect(drawn('duo', portraitSettings({}))).toMatchObject({ layout: 'duo', squareView: 'radar', wideView: 'heat', secondView: 'graph', thirdView: 'ring', fourthView: 'wave', fifthView: 'score', sixthView: undefined })
    expect(drawn('twin')).toMatchObject({ ...kept, layout: 'twin', squareView: 'trail', secondView: 'graph', thirdView: 'off', fourthView: 'spectrum', fifthView: undefined, sixthView: undefined })
    expect(drawn('pillar')).toMatchObject({ ...kept, layout: 'pillar', squareView: 'trail', secondView: 'graph', thirdView: 'off', fourthView: 'wave', fifthView: undefined, sixthView: undefined })
    expect(drawnSources(drawn('cinema'))).toEqual({})
    expect(drawnSources(drawn('poster'))).toEqual({ sixth: 'mr' })
    expect(portraitPatch({ ...picked, layout: 'cinema' })).toEqual({ layout: 'cinema', ...saved })
    expect(portraitPatch(picked)).toEqual(saved)
  })
  it('세로에서 한 칸을 고르면 그 칸만 저장하고, 그 레이아웃의 처음 구성으로 되돌리면 지운다', () => {
    const cinema = portraitSettings({ layout: 'cinema', sixth_view: 'ridge' })
    const shown = { square: 'ridge', wide: 'bars', second: 'graph', third: 'ring', fourth: 'vector' } as const
    expect(pickedViews(cinema, shown)).toEqual({})
    const ring = { ...cinema, ...pickedViews(cinema, { ...shown, square: 'ring' }) }
    expect(portraitPatch(ring)).toEqual({ layout: 'cinema', square_view: 'ring', sixth_view: 'ridge' })
    expect(portraitPatch({ ...ring, layout: 'poster' })).toEqual({ layout: 'poster', square_view: 'ring', sixth_view: 'ridge' })
    expect(portraitPatch({ ...ring, ...pickedViews(ring, shown) })).toEqual({ layout: 'cinema', sixth_view: 'ridge' })
    const chosenBefore = portraitSettings({ layout: 'cinema', square_view: 'ridge' })
    expect(portraitPatch({ ...chosenBefore, ...pickedViews(chosenBefore, { ...shown, third: 'wave' }) })).toEqual({ layout: 'cinema', square_view: 'ridge', third_view: 'wave' })
  })
  it('고르지 않은 칸의 소리도 그 칸이 소리를 그리는 레이아웃이 있으면 저장한다', () => {
    const cinema = portraitSettings({ layout: 'cinema', square_source: 'mr' })
    expect(drawnSources(uprightSettings({ ...initialMonitorSettings(song), portrait: cinema }))).toEqual({ square: 'mr' })
    expect(portraitPatch({ ...cinema, layout: 'panel' })).toEqual({ square_source: 'mr' })
    expect(portraitPatch({ ...cinema, square: 'graph' })).toEqual({ layout: 'cinema', square_view: 'graph' })
  })
})
