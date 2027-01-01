import { readFileSync } from 'node:fs'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'
import { readPracticeFile } from '@/features/practice/file/practiceFile'
import { practiceView } from '@/phone/practiceScreenSource'
import { recolorSubtitles, SUBTITLE_COLORS } from '@/phone/subtitleColors'
import type { Api, SceneLayout, VisualizerStyle } from '@/lib/api'
import kept from './fixtures/subtitleThemes.json'
import { CANVAS } from './fixtures/canvasColors'

it('폰 연습 화면은 연습 파일에서 비주얼라이저 칸을 받고, 그림체는 곡에서 정했을 때만 받는다', async () => {
  const file = await readPracticeFile(new Uint8Array(readFileSync('tests/fixtures/practice.boothplay')))
  const { settings } = practiceView(file)
  expect(settings).toMatchObject({ squareView: 'radar', wideView: 'bars' })
  expect([settings.screenTheme, settings.screenDots]).toEqual([undefined, undefined])
  expect(practiceView({ ...file, theme: 'rpg', dots: false }).settings).toMatchObject({ screenTheme: 'rpg', screenDots: false })
})

it('세로 그림 연습 파일은 레이아웃과 세 번째 칸을 미리보기에 넘긴다', async () => {
  const file = await readPracticeFile(new Uint8Array(readFileSync('tests/fixtures/practice.boothplay')))
  const layout: SceneLayout = { name: 'tall', picture: [28, 28, 268, 636], canvas: CANVAS, panels_stay: true }
  const view = practiceView({ ...file, layout, visualizer: { ...file.visualizer!, second: 'graph', sources: { square: 'mr', second: 'vocals' } } })
  expect(view.settings).toMatchObject({ layout: 'tall', secondView: 'graph', sources: { square: 'mr', second: 'vocals' } })
  expect(await view.source.previewSubtitles('', request('smooth'))).toMatchObject({ layout })
})

it('계기 가득 연습 파일은 작은 세 칸을 미리보기에 넘긴다', async () => {
  const file = await readPracticeFile(new Uint8Array(readFileSync('tests/fixtures/practice.boothplay')))
  const view = practiceView({ ...file, visualizer: { ...file.visualizer!, third: 'ring', fourth: 'spectrum', fifth: 'plexus' } })
  expect(view.settings).toMatchObject({ thirdView: 'ring', fourthView: 'spectrum', fifthView: 'plexus' })
})

it('세로 화면이 있는 파일은 세웠을 때의 자막과 비주얼라이저를 따로 주고, 옛 파일에는 없다', async () => {
  const old = await readPracticeFile(new Uint8Array(readFileSync('tests/fixtures/practice.boothplay')))
  expect(practiceView(old).upright).toBeNull()
  const file = await readPracticeFile(new Uint8Array(readFileSync('tests/fixtures/practice-portrait.boothplay')))
  const { source, settings, upright } = practiceView(file)
  expect(settings).toEqual(practiceView(old).settings)
  expect(upright).toMatchObject({ canvas: file.portrait!.layout.canvas, settings: { layout: 'panel', squareView: 'radar', wideView: 'bars', secondView: 'graph', thirdView: 'ring', fourthView: 'wave', fifthView: 'vector', sixthView: 'spectrum' } })
  for (const style of STYLES) {
    expect(await source.previewSubtitles('', request(style))).toMatchObject({ ass: (await practiceView(old).source.previewSubtitles('', request(style))).ass })
    const standing = await source.previewSubtitles('', { ...request(style), layout: 'panel' })
    expect(standing).toEqual({ ass: file.portrait!.subtitles[style] ?? recolorSubtitles(file.portrait!.subtitles.smooth!, style), layout: file.portrait!.layout })
    expect(standing.ass).toContain('PlayResX: 720\n')
  }
  const query = { square_view: 'radar', wide_view: 'bars' } as const
  expect(await source.getVisualizerScene('', query)).toBe(file.visualizer!.scene)
  expect(await source.getVisualizerScene('', { ...query, layout: 'panel' })).toBe(file.portrait!.visualizer!.scene)
  const portrait = { ...file.portrait!, layout: { ...file.portrait!.layout, name: 'cinema' as const } }
  const cinema = practiceView({ ...file, portrait })
  expect(cinema.upright!.settings.layout).toBe('cinema')
  expect((await cinema.source.previewSubtitles('', { ...request('smooth'), layout: 'cinema' })).ass).toBe(portrait.subtitles.smooth)
  expect(await cinema.source.getVisualizerScene('', { ...query, layout: 'cinema' })).toBe(portrait.visualizer!.scene)
})

it('세로 칸의 사진·영상은 칸마다 주소를 만들어 미리보기에 넘기고, 닫을 때 만든 주소를 모두 푼다', async () => {
  let made = 0
  const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${made += 1}`)
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const file = await readPracticeFile(new Uint8Array(readFileSync('tests/fixtures/practice-media.boothplay')))
  const view = practiceView(file)
  expect(view.song.slot_media).toMatchObject({ third: { kind: 'image' }, closeup: { kind: 'video' } })
  expect([view.source.slotMediaUrl('', 'third', view.song.slot_media!.third!.filename), view.source.slotMediaUrl('', 'closeup', view.song.slot_media!.closeup!.filename)]).toEqual(['blob:2', 'blob:3'])
  expect(create.mock.calls.map(([blob]) => (blob as Blob).type)).toEqual(['image/png', 'image/png', 'video/mp4'])
  view.release()
  expect(revoke.mock.calls.map(([url]) => url)).toEqual(['blob:1', 'blob:2', 'blob:3'])
  create.mockRestore(); revoke.mockRestore()
})

it('폰을 눕힌 화면은 가로에 넣은 배경을, 세운 화면은 세로에 넣은 파일을 같은 칸이라도 저마다 쓴다', async () => {
  let made = 0
  const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${made += 1}`)
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const file = await readPracticeFile(new Uint8Array(readFileSync('tests/fixtures/practice-media.boothplay')))
  const { source, song, settings, release } = practiceView({ ...file, visualizer: { ...file.visualizer!, trackerColors: { third: 'blue' } }, backdrops: { third: file.portrait!.media.closeup } })
  const [upright, landscape] = [song.slot_media!.third!, song.landscape_media!.third!]
  expect([upright.kind, landscape.kind]).toEqual(['image', 'video'])
  expect([source.slotMediaUrl('', 'third', upright.filename), source.slotMediaUrl('', 'third', landscape.filename)]).toEqual(['blob:2', 'blob:4'])
  expect(settings.trackerColors).toEqual({ third: 'blue' })
  release()
  expect(revoke).toHaveBeenCalledWith('blob:4')
  expect(practiceView(file).song.landscape_media).toEqual({})
  create.mockRestore(); revoke.mockRestore()
})

it('폰도 칸마다 고른 트래커 색을 미리보기와 같은 설정으로 받는다', async () => {
  const file = await readPracticeFile(new Uint8Array(readFileSync('tests/fixtures/practice-portrait.boothplay')))
  const portrait = { ...file.portrait!, visualizer: { ...file.portrait!.visualizer!, trackerColors: { third: 'auto', fourth: 'pink' } as const } }
  expect(practiceView({ ...file, portrait }).upright!.settings.trackerColors).toEqual({ third: 'auto', fourth: 'pink' })
  expect(practiceView(file).upright!.settings.trackerColors).toBeUndefined()
})

it('화면이 열려 있어도 칸에 넣은 파일의 원본 바이트는 메모리에서 풀린다', async () => {
  setFlagsFromString('--expose-gc')
  const collect = runInNewContext('gc') as () => void
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:1')
  const open = async () => {
    const file = await readPracticeFile(new Uint8Array(readFileSync('tests/fixtures/practice-media.boothplay')))
    const bytes = Object.values(file.portrait!.media).map(({ data }) => new WeakRef(data))
    return { view: practiceView(file), bytes }
  }
  const { view, bytes } = await open()
  create.mockRestore()
  await new Promise((resolve) => { setTimeout(resolve, 0) })
  collect()
  expect(bytes).toHaveLength(2)
  expect(bytes.map((ref) => ref.deref() === undefined)).toEqual([true, true])
  expect(view.upright).not.toBeNull()
})

const STYLES: VisualizerStyle[] = ['smooth', 'dots', 'rpg', 'synth', 'dither', 'akira', 'jelly', 'riso']
const request = (style: VisualizerStyle): Parameters<Api['previewSubtitles']>[1] => ({ resolution: '1280x720', box: false, box_opacity: 60, draft: [], visualizer_style: style })

it('가사 색 표와 바꾼 결과가 PC(파이썬)와 같다', () => {
  expect(SUBTITLE_COLORS).toEqual(kept.colors)
  for (const style of STYLES) expect(recolorSubtitles(kept.subtitles.smooth, style)).toBe(kept.subtitles[style])
})

it('폰에서 고른 테마의 자막을 보이고, 테마 자막이 없는 옛 파일은 색만 바꾼다', async () => {
  const file = await readPracticeFile(new Uint8Array(readFileSync('tests/fixtures/practice.boothplay')))
  const shown = async (source: typeof file, style: VisualizerStyle) => (await practiceView(source).source.previewSubtitles('', request(style))).ass
  expect(await shown(file, 'smooth')).toBe(file.subtitles)
  expect(await shown(file, 'dots')).toContain('\\fnD2Coding')
  expect(await shown(file, 'rpg')).toContain('\\fnBooth Dot')
  const old = { ...file, themeSubtitles: {} }
  for (const style of STYLES) expect(await shown(old, style)).toBe(recolorSubtitles(file.subtitles ?? '', style))
  expect(await shown(old, 'rpg')).not.toContain('\\fn')
  expect(await shown({ ...old, subtitles: null }, 'rpg')).toBeNull()
})
