import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ExportForm } from '@/features/songs/ExportForm'
import { initialExport } from '@/features/songs/songLogic'
import { type ExportSettings, type Model, type Song } from '@/lib/api'
import { videoSummary } from '@/features/songs/exportScreen'
import { applyLook } from '@/features/theme/theme'
import { exportDefaults, modelOf, screenText, songOf, songSource, tipOf } from './fixtures'

const song: Song = songOf({
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null,
  background: null,
  source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 }),
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
})
const ffmpeg: Model = modelOf({ id: 'ffmpeg', arch: 'ffmpeg', purpose: 'tool', description: '', details: null, license: '', size: 1, installed: true, supported: true })

const summary = (current: Song, form: ExportSettings) => {
  const { size, theme, details } = videoSummary(current, form, 'landscape')
  return [size, theme, ...details.map(({ label, value }) => `${label}: ${value}`)]
}
const videoForm = (patch: Partial<ExportSettings>): ExportSettings => ({ ...initialExport(null), formats: ['mp4'], ...patch })

describe('내보내기 영상 설정', () => {
  it('음성 설정에는 영상 전용 항목이 없다', () => {
    const html = renderToStaticMarkup(<ExportForm song={song} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} value={initialExport(song.export_defaults)} onChange={() => {}} />)
    expect(html).not.toContain('id="export-resolution"')
    expect(html).not.toContain('자막 박스')
    expect(html).not.toContain('<h2')
    expect(html).not.toContain('만들어 둔 곡을 여러 키와 형식으로 내보냅니다.')
  })
  it('저장된 영상 설정은 해상도와 테마를 보이고 나머지는 툴팁 목록에 둔다', () => {
    const withBackground: Song = { ...song, background: { filename: 'background.png', original_name: '사진.png' }, export_defaults: exportDefaults({ formats: ['mp4'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1280x720', box: null, box_opacity: 60, screen_theme: 'terminal', box_tone: 'light' }) }
    const html = renderToStaticMarkup(<ExportForm song={withBackground} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} value={initialExport(withBackground.export_defaults)} onChange={() => {}} />)
    expect(screenText(html)).toContain('1280×720')
    expect(screenText(html)).toContain('테마 · TUI Light')
    expect(screenText(html)).not.toMatch(/배경 이미지|60%/)
    expect(html).toContain('aria-label="화면 설정"')
    expect(summary(withBackground, initialExport(withBackground.export_defaults)).slice(2)).toEqual(['배경: 배경 이미지', '박스: 60%'])
    expect(html).not.toContain("'화면' 탭")
    expect(html).not.toContain('id="export-resolution"')
  })

  describe('꺼진 이유를 달아 두는 자리', () => {
    const noFfmpeg = 'MP4를 사용하려면 환경 설정에서 ffmpeg를 받아 주세요.'
    const card = /<div role="group" tabindex="0"[^>]*>(?=<label[^>]*>(?:(?!<\/label>).)*영상 \(MP4\))/
    const submit = /<span\b[^>]*aria-label="내보내기"[^>]*>/
    const render = (models: Model[] | null, value: Partial<ExportSettings>, current: Song = song) => renderToStaticMarkup(<ExportForm song={current} models={models} busy={false} onPrepare={() => {}} onExport={() => {}} value={{ ...initialExport(null), output_dir: '/tmp', ...value }} onChange={() => {}} />)

    it('MP4를 못 쓰면 꺼진 MP4 카드에 이유를 달고 화면에는 [환경 설정]만 남긴다', () => {
      const html = render([], { formats: ['mp3'] })
      expect(tipOf(html, card)).toBe(noFfmpeg)
      expect(html.match(submit)).toBeNull()
      expect(screenText(html)).not.toContain('ffmpeg')
      expect(screenText(html)).toContain('환경 설정')
      expect(screenText(render([ffmpeg], { formats: ['mp3'] }))).not.toContain('환경 설정')
    })

    it('환경 설정으로 풀 수 없는 이유면 [환경 설정]도 보이지 않는다', () => {
      const html = render(null, { formats: ['mp3'] })
      expect(tipOf(html, card)).toBe('처리 도구 상태를 확인하는 중입니다.')
      expect(screenText(html)).not.toMatch(/확인하는 중|환경 설정/)
    })

    it('이미 고른 MP4를 못 쓰면 이유는 카드가 아니라 꺼진 [내보내기]에만 단다', () => {
      const html = render([], { formats: ['mp4'] })
      expect(html.match(card)).toBeNull()
      expect(tipOf(html, submit)).toBe(noFfmpeg)
      expect(html.split(noFfmpeg)).toHaveLength(2)
      expect(screenText(html)).not.toContain('ffmpeg')
    })

    it('저장 폴더가 없으면 칸에는 "정하지 않음", 이유는 꺼진 [내보내기]에 단다', () => {
      const html = render([ffmpeg], { output_dir: '' })
      expect(tipOf(html, submit)).toBe('저장 폴더를 선택해 주세요.')
      expect(screenText(html)).toContain('정하지 않음')
      expect(screenText(html)).not.toContain('저장 폴더를 선택해 주세요.')
    })

    it('보컬과 MR을 모두 끄면 내보내기를 막고, 연습 파일만 고르면 두 카드를 잠근다', () => {
      expect(tipOf(render([ffmpeg], { tracks: [] }), submit)).toBe('보컬이나 MR을 선택해 주세요.')
      const practice = render([ffmpeg], { formats: ['boothplay'], tracks: [] })
      expect(practice.match(submit)).toBeNull()
      expect(tipOf(practice, /<div role="group" tabindex="0"[^>]*>(?=<div[^>]*aria-label="내보낼 소리")/)).toBe('폰용 연습 파일에는 보컬과 MR이 모두 들어갑니다.')
    })

    it('정렬이 끝나지 않은 가사가 있는 곡의 화면을 만들 때만 가사가 빠진다고 알린다', () => {
      const warning = '가사 정렬이 끝나지 않아 가사 없이 내보냅니다.'
      const unaligned: Song = { ...song, status: { ...song.status, alignment: 'stale' } }
      for (const formats of [['mp4'], ['boothplay']] as ExportSettings['formats'][]) expect(screenText(render([ffmpeg], { formats }, unaligned))).toContain(warning)
      expect(render([ffmpeg], { formats: ['mp3'] }, unaligned)).not.toContain(warning)
      expect(render([ffmpeg], { formats: ['mp4'] })).not.toContain(warning)
      expect(render([ffmpeg], { formats: ['mp4'] }, { ...unaligned, has_lyrics: false })).not.toContain(warning)
      expect(render([ffmpeg], { formats: ['mp4'] })).not.toContain('가사 포함')
    })
  })

  it('가사가 들어갈 때만 루비·카운트다운·가사 크기를 적는다', () => {
    const form = videoForm({ ruby: true, title_card: { seconds: 5 }, countdown: { min_gap: 5 }, lyric_scale: 120 })
    expect(summary({ ...song, has_ruby: true }, form)).toEqual(expect.arrayContaining(['가사: 120%, 루비, 카운트다운', '곡 정보 카드: 켬']))
    const without = summary({ ...song, has_ruby: true, status: { ...song.status, alignment: 'stale' } }, form)
    expect(without).toContain('곡 정보 카드: 켬')
    expect(without.join()).not.toMatch(/루비|카운트다운|120%/)
  })

  it('비주얼라이저는 가사 없이도 고른 칸 이름으로 나오고, 음표가 없으면 나오지 않는다', () => {
    const form = videoForm({ lyrics: false, square_view: 'radar', wide_view: 'bars' })
    expect(summary(song, { ...form, box: true })).toContain('비주얼라이저: Radar + Pitch Bars')
    expect(summary(song, { ...form, box: true, square_view: 'graph', wide_view: 'off' })).toContain('비주얼라이저: Graph')
    expect(summary(song, { ...form, box: true, square_view: 'off', wide_view: 'rhythm' })).toContain('비주얼라이저: Note Highway')
    expect(summary(song, { ...form, box: true, square_view: 'off', wide_view: 'off' }).join()).not.toMatch(/박스|비주얼라이저/)
    expect(summary(song, { ...form, box: false, box_opacity: 80 })).toContain('비주얼라이저: Radar + Pitch Bars (바탕 80%)')
    expect(summary({ ...song, note_count: 0 }, form).join()).not.toContain('비주얼라이저')
  })

  it('세로 그림은 레이아웃·배경·가사 크기·세 칸 이름으로 나오고, 단색이면 전체 배경으로 적는다', () => {
    const current: Song = { ...song, background: { filename: 'background.png', original_name: '사진.png' } }
    const form = videoForm({ background: 'image', layout: 'tall', lyric_scale: 120, square_view: 'radar', second_view: 'graph', wide_view: 'bars' })
    expect(summary(current, form).slice(2)).toEqual(['레이아웃: 세로 그림', '배경: 배경 이미지', '가사: 120%', '비주얼라이저: Radar + Graph + Pitch Bars'])
    expect(summary(current, { ...form, background: 'solid' }).slice(2)).toEqual(['배경: 단색', '박스: 없음', '가사: 120%', '비주얼라이저: Radar + Pitch Bars (바탕 60%)'])
  })

  it('곡에서 정한 테마와 밝기를 적고, 정하지 않았으면 앱 테마를 따른다', () => {
    const root = { dataset: {}, classList: { toggle: () => false } } as unknown as HTMLElement
    const theme = (patch: Partial<ExportSettings>) => summary(song, videoForm({ box: true, square_view: 'radar', ...patch }))[1]
    expect([theme({ screen_theme: 'terminal', box_tone: 'light' }), theme({ screen_theme: 'terminal', box_tone: 'dark' }), theme({ screen_theme: 'terminal', box_tone: 'auto' })]).toEqual(['TUI Light', 'TUI Dark', 'TUI Auto'])
    applyLook({ theme: 'rpg', mode: 'light' }, root)
    expect(theme({})).toBe('RPG Dark')
    applyLook({ theme: 'default', mode: 'light' }, root)
    expect(theme({})).toBe('Default Dark')
    expect(theme({ screen_theme: 'terminal', square_view: 'off', lyrics: false })).toBe('TUI')
  })

  it('도트는 그릴 것이 있을 때만 적는다', () => {
    const form = videoForm({ lyrics: false, box: true, square_view: 'radar', screen_dots: false })
    expect(summary(song, form)).toContain('도트: 끔')
    expect(summary(song, { ...form, screen_dots: true })).toContain('도트: 켬')
    expect(summary(song, { ...form, square_view: 'off' }).join()).not.toContain('도트')
  })

  it('비주얼라이저가 없어도 자막이 그리는 외곽선이 있으면 도트를 적는다', () => {
    const current: Song = { ...song, background: { filename: 'background.png', original_name: '사진.png' } }
    const form = videoForm({ background: 'image', screen_dots: true })
    expect(summary(current, { ...form, layout: 'sheet' })).toContain('도트: 켬')
    expect(summary(current, { ...form, layout: 'tall', outlines_off: ['lyrics'] })).toContain('도트: 켬')
    expect(summary(current, { ...form, layout: 'tall', outlines_off: ['background', 'lyrics'] }).join()).not.toContain('도트')
  })

  it('예전 음정 막대 설정은 레이더 + 음정 막대로 요약한다', () => {
    expect(summary(song, { ...initialExport(exportDefaults({ pitch_bars: true })), box: true })).toContain('비주얼라이저: Radar + Pitch Bars')
  })

  it.each(['unaligned', 'absent'] as const)('가사가 들어가지 않을 때 %s 요약에 박스를 표시하지 않는다', (condition) => {
    const current: Song = { ...song, has_lyrics: condition !== 'absent', status: { ...song.status, alignment: condition === 'unaligned' ? 'stale' : 'ready' } }
    const form = { ...initialExport(null), formats: ['mp4'] as ('mp3' | 'mp4')[], background: 'solid' as const, box: true, box_opacity: 60 }
    const html = renderToStaticMarkup(<ExportForm song={current} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} value={form} onChange={() => {}} />)
    expect(html).toContain('1280×720')
    expect(html).not.toContain('<b>박스</b>')
  })

  it('키 태그는 남녀 전환·키·총 반음을 작은 뱃지로 보이고 안내 문구는 두지 않는다', () => {
    const form = { ...initialExport(null), variants: [{ key: 0, gender: null }, { key: 4, gender: 'm2f' as const }, { key: -2, gender: null }, { key: 0, gender: 'f2m' as const }] }
    const html = renderToStaticMarkup(<ExportForm song={song} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} value={form} onChange={() => {}} />)
    const tags = [...html.matchAll(/<li>(.*?)<\/li>/g)].map((match) => match[1].replace(/<button\b.*?<\/button>/g, '').replace(/<[^>]+>/g, '|').split('|').filter(Boolean))
    expect(tags).toEqual([['원키'], ['남→여', '+4', '총 +9'], ['-2'], ['여→남', '총 -5']])
    const total = html.match(/<span [^>]*class="([^"]*)">총 \+9<\/span>/)?.[1].split(' ') ?? []
    expect(total).toEqual(expect.arrayContaining(['border-primary', 'bg-transparent', 'text-primary']))
    for (const base of ['text-fg-inverse', 'bg-primary-subtle', 'text-primary-fg', 'border-primary-border']) expect(total).not.toContain(base)
    expect(html).not.toContain('최종 +9반음')
    expect(html).not.toContain('첫 번째 키는')
    expect(html).not.toContain('파일 이름은 자동으로')
  })

  it('남녀 전환의 조합 상자와 가이드 슬라이더에 이름과 단위를 연결한다', () => {
    const withGuide: Song = { ...song, export_defaults: exportDefaults({ formats: ['mp3'], variants: [{ key: 0, gender: null }], guide: true, guide_level_db: -6.5, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1280x720', box: null, box_opacity: 60 }) }
    const html = renderToStaticMarkup(<ExportForm song={withGuide} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} value={initialExport(withGuide.export_defaults)} onChange={() => {}} />)
    const gender = html.match(/<button\b[^>]*id="export-gender"[^>]*>/)?.[0]
    expect(gender).toContain('role="combobox"')
    expect(gender).toContain('aria-label="남녀 전환"')
    expect(html).toMatch(/<div class="[^"]*\bw-32\b[^"]*"><button\b[^>]*id="export-gender"/)
    expect(html).not.toContain('for="export-gender"')
    expect(html).toMatch(/<label\b[^>]*for="guide-level"[^>]*>음량<\/label>/)
    const slider = html.match(/<input\b[^>]*id="guide-level"[^>]*>/)?.[0]
    expect(slider).toContain('type="range"')
    expect(slider).toContain('min="-30"')
    expect(slider).toContain('max="6"')
    expect(slider).toContain('step="0.5"')
    expect(slider).toContain('aria-valuetext="-6.5 dB"')
    expect(slider).toContain('ui-slider')
    expect(slider).toContain('--slider-mark')
    expect(slider).toMatch(/class="[^"]*\bflex-1\b/)
    expect(slider).not.toContain('width:7rem')
  })

})
