import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProgressBar } from '@/components/ProgressBar'
import { LyricsEditor } from '@/features/songs/LyricsEditor'
import { RubyHowTo, RUBY_HOWTO_LABEL, RUBY_HOWTO_ROUNDS } from '@/features/songs/RubyHowTo'
import { KANA_BORDER_CLASS_NAME, RubyPreview, UNCERTAIN_CLASS_NAME } from '@/features/songs/RubyPreview'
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

  it('가사 편집에는 붙여넣기 › 루비 확인 단계 표시와 "가사" 제목이 없다', () => {
    const html = renderToStaticMarkup(<LyricsEditor api={{} as Api} song={song} busy={false} visible onSaved={() => {}} onMake={async () => {}} />)
    expect(html).not.toContain('가사 편집 단계')
    expect(html).not.toContain('붙여넣기')
    expect(html).not.toMatch(/<h2\b/)
  })

  it('루비 확인 블록은 번호 숫자만 보이고 음절 수·추정 문구·확정 버튼이 없다', () => {
    const block = { number: 7, original: '星ほし', pronunciation: '호시', translation: null, error: null, syllables: 2, pronunciation_syllables: 2, ruby: [{ kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 2, uncertain: true, reading: 2 }] }
    const html = renderToStaticMarkup(<RubyPreview block={block} choice={{ selected: [2] }} onChange={() => {}} />)
    expect(html).toContain('<strong>7</strong>')
    for (const text of ['번째 블록</strong>', '음절', '추정', '확정']) expect(html).not.toContain(text)
  })

  it('불확실한 추정 묶음의 가나에만 약한 점선 밑줄을 긋고, 사용자가 고친 묶음은 뗀다', () => {
    const group = { kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 1, uncertain: true, reading: 2 }
    const block = { number: 1, original: '星ほし空そら', pronunciation: '호시소라', translation: null, error: null, syllables: 4, pronunciation_syllables: 4, ruby: [group, { ...group, kanji_start: 3, kanji_end: 4, start: 4, end: 6, uncertain: false }] }
    const dashed = (html: string) => [...html.matchAll(/<button\b[^>]*aria-label="([^"]+)"[^>]*class="([^"]*)"/g)].filter((match) => match[2].includes(UNCERTAIN_CLASS_NAME)).map((match) => match[1].replace(/^.*한자 묶음의 루비 경계 /, '').replace(/^/, match[1].includes(' 1번째 한자') ? 'g1-' : 'g2-'))
    // 약하게: 1px 회색 점선, 경고색(호박색) 글자·굵은 선 없음
    expect(KANA_BORDER_CLASS_NAME).toBe('border-b border-dashed')
    expect(UNCERTAIN_CLASS_NAME).toBe('border-slate-400')
    const html = renderToStaticMarkup(<RubyPreview block={block} choice={{ selected: [1, 1] }} onChange={() => {}} />)
    // 불확실한 1번 묶음의 가나 둘(루비 ほ, 본문 し)만 긋고, 확실한 2번 묶음은 긋지 않는다
    expect(dashed(html)).toEqual(['g1-1', 'g1-2'])
    // 높이가 흔들리지 않게 확실한 묶음을 포함한 모든 가나가 같은 점선 테두리 클래스를 갖고, 색만 다르다
    const kana = [...html.matchAll(/<button\b[^>]*class="([^"]*)"/g)].map((match) => match[1].split(' '))
    expect(kana).toHaveLength(4)
    for (const classes of kana) expect(classes).toEqual(expect.arrayContaining(['border-b', 'border-dashed']))
    expect(kana.map((classes) => classes.includes('border-slate-400') ? 'shown' : classes.includes('border-transparent') ? 'hidden' : 'none')).toEqual(['shown', 'shown', 'hidden', 'hidden'])
    expect(html).not.toMatch(/amber|border-b-2/)
    expect(dashed(renderToStaticMarkup(<RubyPreview block={block} choice={{ selected: [1, 1] }} edited={new Set([0])} onChange={() => {}} />))).toEqual([])
  })

  it('루비 사용법 애니메이션은 3회 반복하고, 모션을 줄이면 누르기 전 장면에서 멈춘다', () => {
    const html = renderToStaticMarkup(<RubyHowTo />)
    expect(html).toContain(`aria-label="${RUBY_HOWTO_LABEL}"`)
    const css = readFileSync('src/renderer/src/styles.css', 'utf8')
    const animated = [...html.matchAll(/<g\b[^>]*class="([^"]*animate-\[([a-z-]+)_[^"]*)"[^>]*>/g)]
    // 커서·누르기 전·누른 뒤 세 요소가 각자 3회 반복 키프레임을 쓰고, 그 키프레임이 styles.css에 있다
    expect(animated.map((match) => match[2]).sort()).toEqual(['ruby-howto-after', 'ruby-howto-before', 'ruby-howto-cursor'])
    for (const [, classes, name] of animated) {
      expect(classes).toContain(`_${RUBY_HOWTO_ROUNDS}]`)
      expect(classes).not.toContain('infinite')
      expect(classes.split(' ')).toContain('motion-reduce:animate-none')
      expect(css).toContain(`@keyframes ${name} {`)
    }
    // 정지 프레임(애니메이션 없음)은 누르기 전 장면 + 커서가 본문 가나 위
    expect(html).toMatch(/<g\b[^>]*data-frame="after"[^>]*opacity="0"/)
    expect(html).not.toMatch(/<g\b[^>]*data-frame="before"[^>]*opacity=/)
    expect(html).toMatch(/<g\b[^>]*data-cursor[^>]*style="transform:translate\(96px, 64px\)"/)
  })
})
