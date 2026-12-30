import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ExportForm } from '@/features/songs/ExportForm'
import { initialExport } from '@/features/songs/songLogic'
import { type ExportSettings, type Model, type Song } from '@/lib/api'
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

describe('내보내기 영상 설정', () => {
  it('음성 설정에는 영상 전용 항목이 없다', () => {
    const html = renderToStaticMarkup(<ExportForm song={song} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} value={initialExport(song.export_defaults)} onChange={() => {}} />)
    expect(html).not.toContain('id="export-resolution"')
    expect(html).not.toContain('자막 박스')
    expect(html).not.toContain('<h2')
    expect(html).not.toContain('만들어 둔 곡을 여러 키와 형식으로 내보냅니다.')
  })
  it('저장된 영상 설정은 요약으로 보여 준다', () => {
    const withBackground: Song = { ...song, background: { filename: 'background.png', original_name: '사진.png' }, export_defaults: exportDefaults({ formats: ['mp4'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1280x720', box: null, box_opacity: 60 }) }
    const html = renderToStaticMarkup(<ExportForm song={withBackground} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} value={initialExport(withBackground.export_defaults)} onChange={() => {}} />)
    expect(html).toContain('1280×720')
    expect(html).toContain('배경 이미지')
    expect(html).toContain('박스 60%')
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

    it.each([
      ['가사가 없으면', { has_lyrics: false }, "가사는 편집기 '가사' 탭에서 넣을 수 있습니다."],
      ['정렬 전이면', { status: { ...song.status, alignment: 'stale' } }, "가사 정렬이 끝나지 않아 가사 없이 내보냅니다. 편집기 '가사' 탭에서 고칠 수 있습니다."]
    ] as const)('%s 꺼진 가사 포함 칸에 이유를 단다', (_name, patch, reason) => {
      const html = render([ffmpeg], { formats: ['mp4'] }, { ...song, ...patch })
      expect(tipOf(html, /<div role="group" tabindex="0"[^>]*>(?=<label[^>]*>(?:(?!<\/label>).)*가사 포함)/)?.replaceAll('&#x27;', "'")).toBe(reason)
      expect(screenText(html)).toContain('가사 포함')
      expect(screenText(html)).not.toContain('탭에서')
    })
  })

  it('가사 포함 여부에 맞춰 추가 기능 요약을 표시한다', () => {
    const current = { ...song, has_ruby: true }
    const form = { ...initialExport(null), formats: ['mp4'] as ('mp3' | 'mp4')[], ruby: true, title_card: { seconds: 5 }, countdown: { min_gap: 5 } }
    const render = (lyrics: boolean) => renderToStaticMarkup(<ExportForm song={current} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} value={{ ...form, lyrics }} onChange={() => {}} />)
    const withLyrics = render(true)
    expect(withLyrics).toContain('루비')
    expect(withLyrics).toContain('곡 정보 카드')
    expect(withLyrics).toContain('카운트다운')
    const withoutLyrics = render(false)
    expect(withoutLyrics).toContain('곡 정보 카드')
    expect(withoutLyrics).not.toContain('루비')
    expect(withoutLyrics).not.toContain('카운트다운')
  })

  it('비주얼라이저는 가사 없이도 고른 칸 이름으로 요약에 나오고, 음표가 없으면 나오지 않는다', () => {
    const form = { ...initialExport(null), formats: ['mp4'] as ('mp3' | 'mp4')[], lyrics: false, square_view: 'radar' as const, wide_view: 'bars' as const }
    const render = (current: Song, value: ExportSettings) => renderToStaticMarkup(<ExportForm song={current} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} value={value} onChange={() => {}} />)
    expect(render(song, form)).toContain('Radar + Pitch Bars')
    expect(render(song, { ...form, box: true })).toContain('어두운 박스 60% · Radar + Pitch Bars<')
    expect(render(song, { ...form, box: true, square_view: 'graph', wide_view: 'off' })).toContain('어두운 박스 60% · Graph<')
    expect(render(song, { ...form, box: true, square_view: 'off', wide_view: 'rhythm' })).toContain('어두운 박스 60% · Note Highway<')
    expect(render(song, { ...form, box: true, square_view: 'off', wide_view: 'off' })).not.toMatch(/박스|Pitch Bars|Radar/)
    expect(render(song, { ...form, box: true, box_tone: 'light' })).toContain('밝은 박스 60%')
    expect(render(song, { ...form, box: false, box_tone: 'light', box_opacity: 80 })).toContain('박스 없음 · Radar + Pitch Bars(밝은 바탕 80%)')
    expect(render(song, { ...form, box: false })).toContain('박스 없음 · Radar + Pitch Bars(어두운 바탕 60%)')
    expect(render(song, { ...form, box: true, box_tone: 'auto' })).toContain('배경에 맞춘 박스 60%')
    expect(render({ ...song, note_count: 0 }, form)).not.toMatch(/Pitch Bars|Radar/)
  })

  it('세로 그림은 요약에 레이아웃·바탕·가사 크기·세 칸 이름으로 나오고, 단색이면 전체 배경으로 요약한다', () => {
    const current: Song = { ...song, background: { filename: 'background.png', original_name: '사진.png' } }
    const form = { ...initialExport(null), formats: ['mp4'] as ('mp3' | 'mp4')[], background: 'image' as const, layout: 'tall' as const, box_tone: 'light' as const, lyric_scale: 120, square_view: 'radar' as const, second_view: 'graph' as const, wide_view: 'bars' as const }
    const render = (value: ExportSettings) => renderToStaticMarkup(<ExportForm song={current} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} value={value} onChange={() => {}} />)
    expect(render(form)).toContain('1280×720 · 세로 그림 · 배경 이미지 · 라이트 · 가사 120% · Radar + Graph + Pitch Bars<')
    const solid = render({ ...form, background: 'solid' })
    expect(solid).toContain('단색 · 박스 없음 · 가사 120% · Radar + Pitch Bars(밝은 바탕 60%)')
    expect(solid).not.toContain('세로 그림')
  })

  it('곡에서 정한 화면 테마와 도트를 요약에 적고, 비주얼라이저가 없으면 도트는 뺀다', () => {
    const form = { ...initialExport(null), formats: ['mp4'] as ('mp3' | 'mp4')[], lyrics: false, box: true, square_view: 'radar' as const, screen_theme: 'terminal' as const, screen_dots: false }
    const render = (value: ExportSettings) => renderToStaticMarkup(<ExportForm song={song} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} value={value} onChange={() => {}} />)
    expect(render(form)).toContain('어두운 박스 60% · TUI 테마 · 도트 끔 · Radar<')
    expect(render({ ...form, screen_theme: undefined, screen_dots: true })).toContain('어두운 박스 60% · 도트 · Radar<')
    expect(render({ ...form, square_view: 'off', title_card: null })).not.toMatch(/테마|도트/)
    expect(render({ ...form, square_view: 'off', title_card: { seconds: 5 } })).toMatch(/TUI 테마(?! · 도트)/)
  })

  it('비주얼라이저가 없어도 자막이 그리는 외곽선이 있으면 도트를 요약에 적는다', () => {
    const current: Song = { ...song, background: { filename: 'background.png', original_name: '사진.png' } }
    const form = { ...initialExport(null), formats: ['mp4'] as ('mp3' | 'mp4')[], background: 'image' as const, screen_dots: true }
    const render = (layout: 'sheet' | 'tall', outlines_off?: ('background' | 'lyrics')[]) => renderToStaticMarkup(<ExportForm song={current} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} value={{ ...form, layout, outlines_off }} onChange={() => {}} />)
    expect(render('sheet')).toContain(' · 도트<')
    expect(render('tall', ['lyrics'])).toContain(' · 도트<')
    expect(render('tall', ['background', 'lyrics'])).not.toContain('도트')
  })

  it('예전 음정 막대 설정은 레이더 + 음정 막대로 요약한다', () => {
    const form = { ...initialExport(exportDefaults({ pitch_bars: true })), formats: ['mp4'] as ('mp3' | 'mp4')[], lyrics: false, box: true }
    expect(renderToStaticMarkup(<ExportForm song={song} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} value={form} onChange={() => {}} />)).toContain('어두운 박스 60% · Radar + Pitch Bars<')
  })

  it.each(['unchecked', 'unaligned', 'absent'] as const)('가사를 포함하지 않을 때 %s 요약에 박스를 표시하지 않는다', (condition) => {
    const current: Song = { ...song, has_lyrics: condition !== 'absent', status: { ...song.status, alignment: condition === 'unaligned' ? 'stale' : 'ready' } }
    const form = { ...initialExport(null), formats: ['mp4'] as ('mp3' | 'mp4')[], background: 'solid' as const, box: true, box_opacity: 60, lyrics: condition !== 'unchecked' }
    const html = renderToStaticMarkup(<ExportForm song={current} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} value={form} onChange={() => {}} />)
    expect(html).toContain('1280×720')
    expect(html).not.toContain('박스 60%')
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
    expect(html).toMatch(/<div class="[^"]*\bw-36\b[^"]*"><button\b[^>]*id="export-gender"/)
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
    expect(slider).toMatch(/class="[^"]*\bw-28\b/)
    expect(slider).not.toContain('width:7rem')
  })

})
