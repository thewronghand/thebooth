import { isValidElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ExportForm } from '@/features/songs/ExportForm'
import { createApi, type Api, type Model, type Song } from '@/lib/api'

const song: Song = {
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null,
  background: null,
  source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 },
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
}
const ffmpeg: Model = { id: 'ffmpeg', arch: 'ffmpeg', purpose: 'tool', description: '', license: '', size: 1, installed: true, supported: true }

describe('내보내기 영상 설정', () => {
  it('MP4를 선택하지 않으면 이미지, 박스, 해상도를 비활성화하고 이유를 표시한다', () => {
    const html = renderToStaticMarkup(<ExportForm api={{} as Api} song={song} setSong={() => {}} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} />)
    expect(html).toContain('MP4를 선택하면 설정할 수 있습니다.')
    expect(html).toMatch(/<fieldset disabled="" class="space-y-4/)
    expect(html).toMatch(/id="box-opacity"[^>]*disabled=""/)
    expect(html).toContain('단색 배경')
    expect(html).toContain('해상도')
    const trigger = html.match(/<button\b[^>]*\bid="export-resolution"[^>]*>/)?.[0]
    expect(trigger).toContain('role="combobox"')
    expect(trigger).toContain('disabled=""')
  })
  it('MP4와 배경이 있으면 박스를 기본으로 켜고 영상 설정을 사용할 수 있다', () => {
    const withBackground: Song = { ...song, background: { filename: 'background.png', original_name: '사진.png' }, export_defaults: { formats: ['mp4'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1280x720', box: null, box_opacity: 60 } }
    const html = renderToStaticMarkup(<ExportForm api={{} as Api} song={withBackground} setSong={() => {}} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} />)
    expect(html).not.toContain('MP4를 선택하면 설정할 수 있습니다.')
    expect(html).toContain('사진.png')
    expect(html).toContain('aria-label="지우기" title="지우기"')
    expect(html).toContain('aria-label="원키 삭제" title="원키 삭제"')
    const boxLabel = html.match(/<label\b[^>]*>(?:(?!<\/label>)[\s\S])*자막 박스<\/label>/)?.[0]
    expect(boxLabel).toMatch(/<input\b[^>]*type="checkbox"[^>]*checked=""/)
    const trigger = html.match(/<button\b[^>]*\bid="export-resolution"[^>]*>/)?.[0]
    expect(trigger).toContain('role="combobox"')
    expect(trigger).not.toContain('disabled')
  })

  it('MP4를 사용할 수 없으면 같은 이름의 체크박스를 비활성화한다', () => {
    const html = renderToStaticMarkup(<ExportForm api={{} as Api} song={song} setSong={() => {}} models={null} busy={false} onPrepare={() => {}} onExport={() => {}} />)
    const label = html.match(/<label\b[^>]*>(?:(?!<\/label>)[\s\S])*MP4<\/label>/)?.[0]
    expect(label).toMatch(/<input\b[^>]*type="checkbox"[^>]*disabled=""/)
    expect(label).toContain('peer-disabled:opacity-50')
    expect(html).toContain('처리 도구 상태를 확인하는 중입니다.')
  })

  it('남녀 전환의 조합 상자와 가이드 슬라이더에 이름과 단위를 연결한다', () => {
    const withGuide: Song = { ...song, export_defaults: { formats: ['mp3'], variants: [{ key: 0, gender: null }], guide: true, guide_level_db: -6.5, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1280x720', box: null, box_opacity: 60 } }
    const html = renderToStaticMarkup(<ExportForm api={{} as Api} song={withGuide} setSong={() => {}} models={[ffmpeg]} busy={false} onPrepare={() => {}} onExport={() => {}} />)
    const gender = html.match(/<button\b[^>]*id="export-gender"[^>]*>/)?.[0]
    expect(gender).toContain('role="combobox"')
    expect(gender).toContain('aria-label="남녀 전환"')
    expect(html).toMatch(/<div class="[^"]*\bw-40\b[^"]*"><button\b[^>]*id="export-gender"/)
    expect(html).not.toContain('for="export-gender"')
    expect(html).toMatch(/<label\b[^>]*for="export-resolution"[^>]*>해상도<\/label>/)
    expect(html).toMatch(/<label\b[^>]*for="guide-level"[^>]*>음량<\/label>/)
    const slider = html.match(/<input\b[^>]*id="guide-level"[^>]*>/)?.[0]
    expect(slider).toContain('type="range"')
    expect(slider).toContain('min="-30"')
    expect(slider).toContain('max="6"')
    expect(slider).toContain('step="0.5"')
    expect(slider).toContain('aria-valuetext="-6.5 dB"')
    expect(slider).toContain('ui-slider')
    expect(slider).toMatch(/class="[^"]*\bw-32\b/)
    expect(slider).not.toContain('width:8rem')
  })

  it('숫자를 입력하고 blur한 값이 실제 내보내기 요청에 전달된다', async () => {
    const slots: unknown[] = []
    const dependencies: unknown[][] = []
    let cursor = 0
    vi.resetModules()
    vi.doMock('react', async (importOriginal) => ({
      ...await importOriginal<typeof import('react')>(),
      useState: (initial: unknown) => {
        const index = cursor++
        if (!(index in slots)) slots[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial
        return [slots[index], (next: unknown) => { slots[index] = typeof next === 'function' ? (next as (previous: unknown) => unknown)(slots[index]) : next }]
      },
      useEffect: (_effect: unknown, deps: unknown[]) => { dependencies.push(deps) }
    }))
    const fetchSpy = vi.fn(async () => new Response('{"job_id":"job-1"}', { status: 202 }))
    vi.stubGlobal('fetch', fetchSpy)
    try {
      const { ExportForm: StatefulExportForm } = await import('@/features/songs/ExportForm')
      const { BoxOpacityControls, BoxOpacityInput } = await import('@/features/songs/BoxOpacityInput')
      const withBackground: Song = { ...song, background: { filename: 'background.png', original_name: '사진.png' }, export_defaults: { formats: ['mp4'], variants: [{ key: 0, gender: null }], guide: true, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1280x720', box: null, box_opacity: 60 } }
      const api = createApi({ baseUrl: 'http://127.0.0.1:8000', token: 'test' })
      const render = (currentSong = withBackground) => {
        cursor = 0
        return StatefulExportForm({ api, song: currentSong, setSong: () => {}, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport: (form) => { void api.exportSong(currentSong.id, form) } })
      }
      function find(value: unknown, predicate: (element: ReactElement<{ children?: unknown; onClick?: () => void; id?: string; onValueChange?: (value: number) => void; value?: number }>) => boolean): ReactElement<{ children?: unknown; onClick?: () => void; id?: string; onValueChange?: (value: number) => void; value?: number }> | undefined {
        if (Array.isArray(value)) {
          for (const child of value) { const found = find(child, predicate); if (found) return found }
        } else if (isValidElement<{ children?: unknown; onClick?: () => void; id?: string; onValueChange?: (value: number) => void; value?: number }>(value)) {
          if (predicate(value)) return value
          return find(value.props.children, predicate)
        }
        return undefined
      }
      type ControlsProps = Parameters<typeof BoxOpacityControls>[0]
      type InputProps = Parameters<typeof BoxOpacityInput>[0]
      type InputEvents = { value: string; onChange: (event: { target: { value: string } }) => void; onBlur: (event: { currentTarget: { value: string } }) => void }
      type RangeProps = { value: number }
      const parts = () => {
        const element = find(render(), (child) => child.type === BoxOpacityControls)
        expect(element).toBeDefined()
        return BoxOpacityControls(element!.props as ControlsProps).props.children as [unknown, ReactElement<RangeProps>, ReactElement<InputProps>, unknown]
      }
      const input = () => BoxOpacityInput(parts()[2].props).props as InputEvents
      render()
      const firstDependencies = dependencies.at(-1)
      render({ ...withBackground, background: { ...withBackground.background! } })
      const nextDependencies = dependencies.at(-1)
      expect(nextDependencies).toHaveLength(firstDependencies!.length)
      firstDependencies!.forEach((value, index) => expect(nextDependencies![index]).toBe(value))
      input().onChange({ target: { value: '5' } })
      expect(input().value).toBe('5')
      expect(parts()[1].props.value).toBe(60)
      input().onChange({ target: { value: '50' } })
      input().onBlur({ currentTarget: { value: '50' } })
      expect([input().value, parts()[1].props.value]).toEqual(['50', 50])
      const slider = find(render(), (child) => child.props.id === 'guide-level')
      expect(slider?.props.onValueChange).toBeTypeOf('function')
      slider?.props.onValueChange?.(-12.5)
      expect(find(render(), (child) => child.props.id === 'guide-level')?.props.value).toBe(-12.5)
      const button = find(render(), (child) => child.props.children === '내보내기' && typeof child.props.onClick === 'function')
      expect(button).toBeDefined()
      button!.props.onClick!()
      await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce())
      const [, request] = fetchSpy.mock.calls[0] as unknown as [URL, RequestInit]
      const body: unknown = JSON.parse(String(request.body))
      expect(body).toMatchObject({ resolution: '1280x720', box_opacity: 50, guide: true, guide_level_db: -12.5 })
      expect(body).not.toHaveProperty('box')
    } finally {
      vi.unstubAllGlobals()
      vi.doUnmock('react')
      vi.resetModules()
    }
  })
})
