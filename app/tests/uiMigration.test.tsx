import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProgressBar } from '@/components/ProgressBar'
import { LyricsEditor } from '@/features/songs/LyricsEditor'
import type { Api, Song } from '@/lib/api'

const song: Song = {
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, job: null,
  background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 },
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
}

describe('진행률과 가사 단계 표시', () => {
  it('결정형 진행률은 0~100으로 바꾸고 범위를 제한한다', () => {
    const html = renderToStaticMarkup(<ProgressBar value={0.375} label="받기 진행률" />)
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-label="받기 진행률"')
    expect(html).toContain('aria-valuenow="38"')
    expect(html).toContain('width:38%')
    expect(renderToStaticMarkup(<ProgressBar value={2} label="진행률" />)).toContain('aria-valuenow="100"')
    expect(renderToStaticMarkup(<ProgressBar value={-1} label="진행률" />)).toContain('aria-valuenow="0"')
  })

  it('불확정 진행률은 이름이 있는 진행 막대를 현재 값 없이 표시한다', () => {
    const html = renderToStaticMarkup(<ProgressBar value={null} label="처리 진행률" />)
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-label="처리 진행률"')
    expect(html).not.toContain('aria-valuenow')
    expect(html).not.toContain('aria-valuemin')
    expect(html).not.toContain('aria-valuemax')
    expect(html).toContain('progress-indeterminate')
    expect(html).not.toContain('width:35%')
  })

  it('결정형과 불확정 막대는 같은 높이와 트랙·채움 색을 쓴다', () => {
    const classes = (value: number | null) => {
      const html = renderToStaticMarkup(<ProgressBar value={value} label="진행률" />)
      const divs = [...html.matchAll(/<div\b[^>]*class="([^"]+)"[^>]*>/g)]
      return divs.map((match) => match[1].split(' '))
    }
    for (const value of [null, 0.5]) {
      const [track, fill] = classes(value)
      expect(track).toEqual(expect.arrayContaining(['h-2.5', 'bg-bg-subtle']))
      expect(fill).toContain('bg-primary-fg')
    }
  })

  it('가사 단계의 이름, 현재 단계와 건너뛰기를 보조기술에 노출한다', () => {
    const html = renderToStaticMarkup(<LyricsEditor api={{} as Api} song={song} busy={false} visible onSaved={() => {}} onMake={async () => {}} onChanged={() => {}} />)
    expect(html).toMatch(/<ol\b[^>]*aria-label="가사 편집 단계"/)
    expect(html).toMatch(/<li\b[^>]*aria-current="step"[^>]*>[\s\S]*?붙여넣기/)
    expect(html).toMatch(/<li\b[^>]*data-status="skipped-pending"[^>]*>[\s\S]*?루비 확인[\s\S]*?건너뜀 예정/)
    expect(html).not.toContain('루비 확인 (건너뜀)')
  })
})
