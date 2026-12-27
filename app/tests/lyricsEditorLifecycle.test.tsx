import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { ReactNode } from 'react'
import { Checkbox, Modal, Textarea } from '@thewrong/ui'
import { ApiError, type Api, type ParsedLyrics, type Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))

import { InfoTip } from '@/components/InfoTip'
import { IconAction } from '@/features/songs/IconAction'
import { LYRICS_LANGUAGES, LyricsEditor, lyricsUnsaved, RUBY_HINT, RUBY_HINTS } from '@/features/songs/LyricsEditor'
import { RubyHowTo } from '@/features/songs/RubyHowTo'
import { RubyPreview } from '@/features/songs/RubyPreview'
import { songOf, songSource } from './fixtures'

const song: Song = songOf({
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: true, job: null,
  background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 }),
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
})
const parsed: ParsedLyrics = {
  removed_sections: 0, removed_notes: 0, format: 'lines', ruby: false,
  blocks: [{ number: 1, original: '가사', pronunciation: '', translation: null, ruby: [], syllables: 0, pronunciation_syllables: 0, error: null }]
}
const button = (tree: ReactNode, name: string): Element | undefined => findElement(tree, (element) => element.props.children === name && typeof element.props.onClick === 'function')
const input = (tree: ReactNode): Element => {
  const element = findElement(tree, (item) => item.type === Textarea && item.props.id === 'lyrics-text')
  if (!element) throw new Error('가사 입력란이 없습니다.')
  return element
}
const byId = (tree: ReactNode, id: string): Element => {
  const element = findElement(tree, (item) => item.props.id === id)
  if (!element) throw new Error(`요소가 없습니다: ${id}`)
  return element
}
let harness: HookHarness | undefined
let currentSong = song
let save: ReturnType<typeof vi.fn>
let onDirty: Mock<(dirty: boolean) => void>
const openFile = vi.fn()
const readLyricsFile = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  openFile.mockReset(); readLyricsFile.mockReset()
  vi.stubGlobal('window', { setTimeout, clearTimeout, thebooth: { openFile } })
  currentSong = song
  save = vi.fn().mockResolvedValue(song)
  onDirty = vi.fn()
  const api = {
    getLyricsEditor: vi.fn().mockResolvedValue({ text: '이전 가사', language: 'ko', ruby: false, blocks: [{ ruby: [] }] }),
    parseLyrics: vi.fn().mockResolvedValue(parsed),
    saveLyricsEditor: save, readLyricsFile
  } as unknown as Api
  harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onDraftChange: (draft) => onDirty(lyricsUnsaved(draft, currentSong.has_lyrics)) }))
})
afterEach(() => { harness?.unmount(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function typeLyrics(value: string): Promise<void> {
  ;(input(harness!.tree).props.onChange as (event: object) => void)({ target: { value } })
  await harness!.flush()
  await vi.advanceTimersByTimeAsync(180)
  await harness!.flush()
}
async function saveLyrics(): Promise<void> {
  const element = button(harness!.tree, '저장하고 정렬')
  if (!element) throw new Error('저장 버튼이 없습니다.')
  ;(element.props.onClick as () => void)()
  await harness!.flush()
  currentSong = { ...song, status: { ...song.status, alignment: 'ready' } }
  harness!.rerender()
  await harness!.flush()
}

describe('가사 저장과 dirty 상태', () => {
  it('저장하고 정렬을 기다리는 동안 이전 지우기 콜백으로 확인을 열지 않는다', async () => {
    let finish!: (value: Song) => void
    save.mockImplementationOnce(() => new Promise<Song>((resolve) => { finish = resolve }))
    await harness!.flush()
    await typeLyrics('')
    const previousClear = button(harness!.tree, '저장된 가사 지우기')!
    await typeLyrics('새 가사')
    ;(button(harness!.tree, '저장하고 정렬')!.props.onClick as () => void)()
    await harness!.flush()
    expect(save).toHaveBeenCalledOnce()
    ;(previousClear.props.onClick as () => void)()
    await harness!.flush()
    expect(findElement(harness!.tree, (item) => item.type === Modal)?.props.open).toBe(false)
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0][1]).toMatchObject({ text: '새 가사' })
    finish(song)
    await harness!.flush()
    await typeLyrics('')
    ;(button(harness!.tree, '저장된 가사 지우기')!.props.onClick as () => void)()
    await harness!.flush()
    expect(findElement(harness!.tree, (item) => item.type === Modal)?.props.open).toBe(true)
  })

  it('지우기 확인 중에는 이전 저장 콜백이 저장을 시작하지 않는다', async () => {
    await harness!.flush()
    await typeLyrics('새 가사')
    const previousSave = button(harness!.tree, '저장하고 정렬')!
    await typeLyrics('')
    ;(button(harness!.tree, '저장된 가사 지우기')!.props.onClick as () => void)()
    await harness!.flush()
    expect(findElement(harness!.tree, (item) => item.type === Modal)?.props.open).toBe(true)
    ;(previousSave.props.onClick as () => void)()
    await harness!.flush()
    expect(save).not.toHaveBeenCalled()
    expect(findElement(harness!.tree, (item) => item.type === Modal)?.props.open).toBe(true)
  })

  it('가사 저장 후 수정 표시가 사라진다', async () => {
    await harness!.flush()
    await typeLyrics('새 가사')
    await saveLyrics()
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0][1]).toEqual({ text: '새 가사', language: 'ko', ruby: false, format: 'auto', blocks: [{ ruby: [] }] })
    expect(onDirty).toHaveBeenLastCalledWith(false)
  })

  it('저장된 가사가 있는 곡에서 입력을 모두 지우면 저장하지 않은 편집으로 알린다', async () => {
    await harness!.flush()
    await vi.advanceTimersByTimeAsync(180); await harness!.flush()
    await typeLyrics('')
    expect(onDirty).toHaveBeenLastCalledWith(true)
  })

  it('루비 확인 단계에서 루비를 고치면 저장하지 않은 편집으로 알린다', async () => {
    harness!.unmount()
    currentSong = { ...song, make_settings: { ...song.make_settings, lyrics_lang: 'ja' } }
    const japanese: ParsedLyrics = {
      ...parsed, format: 'three_line', ruby: true,
      blocks: [{ ...parsed.blocks[0], original: '星ほし', pronunciation: '호시', ruby: [{ kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 2, uncertain: false, reading: 2 }] }]
    }
    const api = {
      getLyricsEditor: vi.fn().mockResolvedValue({ text: '星ほし\n호시', language: 'ja', ruby: true, blocks: [{ ruby: [2] }] }),
      parseLyrics: vi.fn().mockResolvedValue(japanese),
      saveLyricsEditor: vi.fn().mockResolvedValue(currentSong)
    } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onDraftChange: (draft) => onDirty(lyricsUnsaved(draft, currentSong.has_lyrics)) }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    expect(onDirty).toHaveBeenLastCalledWith(false)
    ;(button(harness.tree, '다음')!.props.onClick as () => void)()
    await harness.flush()
    const preview = findElement(harness.tree, (item) => item.type === RubyPreview)!
    ;(preview.props.onChange as (choice: { selected: number[] }, group: number) => void)({ selected: [1] }, 0)
    await harness.flush()
    expect(onDirty).toHaveBeenLastCalledWith(true)
  })

  it('이전 가사 복원 전에 새 가사를 저장한 뒤 예전 내용으로 되돌리면 수정된 상태로 남는다', async () => {
    await harness!.flush()
    await typeLyrics('새 가사')
    await saveLyrics()
    await typeLyrics('이전 가사')
    expect(onDirty).toHaveBeenLastCalledWith(true)
  })

  it('저장 요청을 기다리는 중 입력을 바꾸면 완료 후에도 수정된 상태를 유지한다', async () => {
    let finish!: (value: Song) => void
    save.mockImplementationOnce(() => new Promise<Song>((resolve) => { finish = resolve }))
    await harness!.flush()
    await typeLyrics('새 가사')
    ;(button(harness!.tree, '저장하고 정렬')!.props.onClick as () => void)()
    await harness!.flush()
    await typeLyrics('다시 고친 가사')
    finish(song)
    await harness!.flush()
    currentSong = { ...song, status: { ...song.status, alignment: 'ready' } }
    harness!.rerender()
    await harness!.flush()
    expect(onDirty).toHaveBeenLastCalledWith(true)
  })

  it('루비 확인 후 저장하면 수정 표시가 사라진다', async () => {
    harness!.unmount()
    currentSong = { ...song, make_settings: { ...song.make_settings, lyrics_lang: 'ja' } }
    const japanese: ParsedLyrics = {
      ...parsed, format: 'three_line', ruby: true,
      blocks: [{ ...parsed.blocks[0], original: '星ほし', pronunciation: '호시', ruby: [{ kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 2, uncertain: false, reading: 2 }] }]
    }
    const api = {
      getLyricsEditor: vi.fn().mockResolvedValue({ text: '星ほし\n호시', language: 'ja', ruby: true, blocks: [{ ruby: [2] }] }),
      parseLyrics: vi.fn().mockResolvedValue(japanese),
      saveLyricsEditor: vi.fn().mockResolvedValue(currentSong)
    } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onDraftChange: (draft) => onDirty(lyricsUnsaved(draft, currentSong.has_lyrics)) }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    ;(button(harness.tree, '다음')!.props.onClick as () => void)()
    await harness.flush()
    ;(button(harness.tree, '저장하고 정렬')!.props.onClick as () => void)()
    await harness.flush()
    currentSong = { ...currentSong, status: { ...currentSong.status, alignment: 'ready' } }
    harness.rerender()
    await harness.flush()
    expect(onDirty).toHaveBeenLastCalledWith(false)
  })

  it('다음·이전으로 단계를 옮기면 그때마다 onStepChange로 알린다', async () => {
    harness!.unmount()
    currentSong = { ...song, make_settings: { ...song.make_settings, lyrics_lang: 'ja' } }
    const japanese: ParsedLyrics = {
      ...parsed, format: 'three_line', ruby: true,
      blocks: [{ ...parsed.blocks[0], original: '星ほし', pronunciation: '호시', ruby: [{ kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 2, uncertain: false, reading: 2 }] }]
    }
    const api = {
      getLyricsEditor: vi.fn().mockResolvedValue({ text: '星ほし\n호시', language: 'ja', ruby: true, blocks: [{ ruby: [2] }] }),
      parseLyrics: vi.fn().mockResolvedValue(japanese),
      saveLyricsEditor: vi.fn().mockResolvedValue(currentSong)
    } as unknown as Api
    const onStep = vi.fn()
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onStepChange: onStep }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    ;(button(harness.tree, '다음')!.props.onClick as () => void)()
    await harness.flush()
    expect(onStep).toHaveBeenLastCalledWith('ruby')
    ;(button(harness.tree, '이전')!.props.onClick as () => void)()
    await harness.flush()
    expect(onStep).toHaveBeenLastCalledWith('paste')
  })

  it('루비 확인은 확정 없이 바로 넘어가고, 추정과 고친 루비를 보이는 그대로 저장한다', async () => {
    harness!.unmount()
    currentSong = { ...song, has_lyrics: false, make_settings: { ...song.make_settings, lyrics_lang: 'ja' } }
    const uncertain = { kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 2, uncertain: true, reading: 2 }
    const certain = { ...uncertain, selected: 1, uncertain: false }
    const japanese: ParsedLyrics = {
      ...parsed, format: 'three_line', ruby: true,
      blocks: [{ ...parsed.blocks[0], original: '星ほし', pronunciation: '호시', ruby: [uncertain] }, { ...parsed.blocks[0], number: 2, original: '星ほし', pronunciation: '호시', ruby: [certain] }, { ...parsed.blocks[0], number: 3, original: '星ほし', pronunciation: '호시', ruby: [uncertain] }]
    }
    const saveLyricsEditor = vi.fn().mockResolvedValue(currentSong)
    const api = {
      getLyricsEditor: vi.fn().mockResolvedValue({ text: '星ほし\n호시\n\n星ほし\n호시\n\n星ほし\n호시', language: 'ja', ruby: true, format: 'auto', blocks: [] }),
      parseLyrics: vi.fn().mockResolvedValue(japanese),
      saveLyricsEditor
    } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {} }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    ;(button(harness.tree, '다음')!.props.onClick as () => void)()
    await harness.flush()
    expect(findElement(harness.tree, (item) => typeof item.props.children === 'string' && item.props.children.includes('수정할 게 없으면'))).toBeUndefined()
    expect(button(harness.tree, '저장하고 정렬')).toBeDefined()
    expect(findElement(harness.tree, (item) => item.type === RubyHowTo)).toBeDefined()
    expect(findElement(harness.tree, (item) => item.type === Checkbox.Line)).toBeUndefined()
    expect(button(harness.tree, '추정대로 전부 확정')).toBeUndefined()
    const previews = () => { const found: Element[] = []; findElement(harness!.tree, (item) => { if (item.type === RubyPreview) found.push(item); return false }); return found }
    expect(previews().map((item) => (item.props.block as { number: number }).number)).toEqual([1, 2, 3])
    expect(previews().map((item) => item.props.editedGroups)).toEqual([undefined, undefined, undefined])
    ;(previews()[2].props.onChange as (choice: { selected: number[] }, group: number) => void)({ selected: [1] }, 0)
    await harness.flush()
    expect(previews().map((item) => item.props.editedGroups)).toEqual([undefined, undefined, new Set([0])])
    const submit = button(harness.tree, '저장하고 정렬')!
    expect(submit.props.disabled).toBe(false)
    ;(submit.props.onClick as () => void)()
    await harness.flush(); await harness.flush()
    expect(findElement(harness.tree, (item) => item.type === Modal)?.props.open).toBe(false)
    expect(saveLyricsEditor).toHaveBeenCalledOnce()
    expect(saveLyricsEditor.mock.calls[0][1]).toEqual({ text: '星ほし\n호시\n\n星ほし\n호시\n\n星ほし\n호시', language: 'ja', ruby: true, format: 'auto', blocks: [{ ruby: [2] }, { ruby: [1] }, { ruby: [1] }] })
    ;(button(harness.tree, '이전')!.props.onClick as () => void)()
    await harness.flush()
    await typeLyrics('星ほし\n호시\n\n星ほし\n호시\n\n星ほし\n호시\n')
    ;(button(harness.tree, '다음')!.props.onClick as () => void)()
    await harness.flush()
    expect(previews().map((item) => item.props.editedGroups)).toEqual([undefined, undefined, undefined])
  })

  it('가사 입력 라벨·미리보기 요약·블록 번호를 짧게 보이고, 루비 처리는 언어·형식 옆에 툴팁과 함께 둔다', async () => {
    harness!.unmount()
    currentSong = { ...song, make_settings: { ...song.make_settings, lyrics_lang: 'ja' } }
    const group = { kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 2, uncertain: false, reading: 2 }
    const japanese: ParsedLyrics = { ...parsed, format: 'three_line', ruby: true, removed_sections: 2, removed_notes: 1, blocks: [{ ...parsed.blocks[0], number: 7, original: '星ほし', pronunciation: '호시', ruby: [group] }] }
    const api = {
      getLyricsEditor: vi.fn().mockResolvedValue({ text: '星ほし\n호시', language: 'ja', ruby: true, format: 'auto', blocks: [{ ruby: [2] }] }),
      parseLyrics: vi.fn().mockResolvedValue(japanese)
    } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {} }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    const label = (id: string) => findElement(harness!.tree, (element) => element.type === 'label' && element.props.htmlFor === id)?.props.children
    expect(label('lyrics-text')).toBe('입력')
    for (const [id, name] of [['lyrics-language', '언어'], ['lyrics-format', '형식']] as const) {
      expect(byId(harness.tree, id).props).toMatchObject({ label: name, labelMode: 'floating', variant: 'box' })
      expect(label(id)).toBeUndefined()
    }
    expect(findElement(harness.tree, (element) => element.type === 'h3' && element.props.children === '미리보기')).toBeDefined()
    expect(findElement(harness.tree, (element) => element.type === 'p' && Array.isArray(element.props.children) && element.props.children.join('') === '총 1개')).toBeDefined()
    expect(findElement(harness.tree, (element) => element.type === 'strong' && element.props.children === 7)).toBeDefined()
    expect(findElement(harness.tree, (element) => typeof element.props['aria-label'] === 'string' && element.props['aria-label'] === '가사 편집 단계')).toBeUndefined()
    const row = findElement(harness.tree, (element) => element.type === 'div' && Boolean(findElement(element.props.children as ReactNode, (item) => item.props.id === 'lyrics-language')) && Boolean(findElement(element.props.children as ReactNode, (item) => item.type === Checkbox.Line)) && !findElement(element.props.children as ReactNode, (item) => item.type === Textarea))
    expect(row).toBeDefined()
    const tip = findElement(row!.props.children as ReactNode, (item) => item.type === InfoTip)!
    expect(tip.props.description).toBe(RUBY_HINT)
    const list = RUBY_HINT as Element
    expect(list.type).toBe('ul'); expect(list.props.className).toContain('list-disc')
    const shown: unknown[] = []
    findElement(list, (item) => { if (item.type === 'li') shown.push(item.props.children); return false })
    expect(shown).toEqual([...RUBY_HINTS])
    expect(RUBY_HINTS).toEqual(['일본어 가사 입력 시 후리가나 표시 지원', '가사 정렬 후 루비 처리 확인 및 수정 가능'])
    expect(tip.props.label).toBe('루비 처리 설명')
    expect(findElement(harness.tree, (element) => typeof element.props.children === 'string' && element.props.children.includes('나무위키'))).toBeUndefined()
    expect(button(harness.tree, '다음')).toBeDefined()
    expect(button(harness.tree, '다음 · 루비 확인')).toBeUndefined()
  })

  it.each([{ blocks: [] }, { blocks: [{ ruby: [] }, { ruby: [] }] }])('복원할 결정의 개수가 다르면 저장된 상태로 표시하지 않는다: %j', async ({ blocks }) => {
    harness!.unmount()
    currentSong = { ...song, status: { ...song.status, alignment: 'ready' } }
    const api = {
      getLyricsEditor: vi.fn().mockResolvedValue({ text: '현재 가사', language: 'ko', ruby: false, format: 'auto', blocks }),
      parseLyrics: vi.fn().mockResolvedValue(parsed)
    } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onDraftChange: (draft) => onDirty(lyricsUnsaved(draft, currentSong.has_lyrics)) }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    expect(onDirty).toHaveBeenLastCalledWith(true)
    expect(button(harness.tree, '저장하고 정렬')?.props.disabled).toBe(false)
  })

  it('일본어 형식 선택을 복원하고 선택한 값을 미리보기와 저장에 보낸다', async () => {
    harness!.unmount()
    currentSong = { ...song, make_settings: { ...song.make_settings, lyrics_lang: 'ja' }, status: { ...song.status, alignment: 'ready' } }
    const japanese: ParsedLyrics = {
      ...parsed, format: 'three_line', ruby: false,
      blocks: [{ ...parsed.blocks[0], original: '星', pronunciation: 'hoshi' }]
    }
    const parseLyrics = vi.fn().mockResolvedValue(japanese)
    const saveLyricsEditor = vi.fn().mockResolvedValue(currentSong)
    const api = {
      getLyricsEditor: vi.fn().mockResolvedValue({ text: '星\nhoshi', language: 'ja', ruby: false, format: 'three_line', blocks: [{ ruby: [] }] }),
      parseLyrics, saveLyricsEditor
    } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onDraftChange: (draft) => onDirty(lyricsUnsaved(draft, currentSong.has_lyrics)) }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    expect(byId(harness.tree, 'lyrics-format').props.value).toBe('three_line')
    expect(byId(harness.tree, 'lyrics-format').props).toMatchObject({ label: '형식', labelMode: 'floating' })
    expect(byId(harness.tree, 'lyrics-format').props.options).toEqual([
      { value: 'auto', label: '자동 판별' }, { value: 'three_line', label: '원문·발음·번역 세 줄' }, { value: 'lines', label: '한 줄이 한 블록' }
    ])
    expect(parseLyrics).toHaveBeenLastCalledWith('星\nhoshi', 'ja', false, 'three_line')
    expect(button(harness.tree, '타이밍으로')).toBeUndefined()
    ;(byId(harness.tree, 'lyrics-format').props.onValueChange as (value: string) => void)('three_line')
    await harness.flush()
    expect(button(harness.tree, '타이밍으로')).toBeUndefined()
    ;(button(harness.tree, '저장하고 정렬')!.props.onClick as () => void)()
    await harness.flush()
    expect(saveLyricsEditor.mock.calls[0][1]).toEqual({ text: '星\nhoshi', language: 'ja', ruby: false, format: 'three_line', blocks: [{ ruby: [] }] })
  })

  it('형식이 한 줄로 바뀌거나 언어를 바꾸면 루비 선택을 끈다', async () => {
    harness!.unmount()
    currentSong = { ...song, make_settings: { ...song.make_settings, lyrics_lang: 'ja' } }
    const group = { kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 2, uncertain: false, reading: 2 }
    const parseLyrics = vi.fn(async (_text: string, language: string, ruby: boolean, format: string) => {
      if (language !== 'ja' || format === 'lines') return parsed
      return { ...parsed, format: 'three_line' as const, ruby, blocks: [{ ...parsed.blocks[0], ruby: ruby ? [group] : [] }] }
    })
    const api = {
      getLyricsEditor: vi.fn().mockResolvedValue({ text: '星ほし\n호시', language: 'ja', ruby: true, format: 'auto', blocks: [{ ruby: [2] }] }),
      parseLyrics
    } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onDraftChange: (draft) => onDirty(lyricsUnsaved(draft, currentSong.has_lyrics)) }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    const rubyInput = () => findElement(harness!.tree, (element) => element.type === Checkbox.Line)
    expect(rubyInput()?.props.checked).toBe(true)
    ;(byId(harness.tree, 'lyrics-format').props.onValueChange as (value: string) => void)('lines')
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    expect(rubyInput()).toBeUndefined()
    expect(parseLyrics).toHaveBeenLastCalledWith('星ほし\n호시', 'ja', false, 'lines')
    ;(byId(harness.tree, 'lyrics-format').props.onValueChange as (value: string) => void)('three_line')
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    expect(rubyInput()?.props.checked).toBe(false)
    ;(rubyInput()!.props.onChange as (event: object) => void)({ target: { checked: true } })
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    expect(rubyInput()?.props.checked).toBe(true)
    ;(byId(harness.tree, 'lyrics-language').props.onValueChange as (value: string) => void)('ko')
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    expect(findElement(harness.tree, (element) => element.props.id === 'lyrics-format')).toBeUndefined()
    expect(parseLyrics).toHaveBeenLastCalledWith('星ほし\n호시', 'ko', false, 'auto')
    ;(byId(harness.tree, 'lyrics-language').props.onValueChange as (value: string) => void)('ja')
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    expect(byId(harness.tree, 'lyrics-format').props.value).toBe('auto')
    expect(rubyInput()?.props.checked).toBe(false)
  })

  it('자동 판별 결과가 한 줄 형식으로 바뀌어도 루비 선택을 끈다', async () => {
    harness!.unmount()
    currentSong = { ...song, make_settings: { ...song.make_settings, lyrics_lang: 'ja' } }
    const group = { kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 2, uncertain: false, reading: 2 }
    const parseLyrics = vi.fn(async (text: string, _language: string, ruby: boolean) => {
      if (text === '星\n空') return parsed
      return { ...parsed, format: 'three_line' as const, ruby, blocks: [{ ...parsed.blocks[0], ruby: ruby ? [group] : [] }] }
    })
    const api = {
      getLyricsEditor: vi.fn().mockResolvedValue({ text: '星ほし\n호시', language: 'ja', ruby: true, format: 'auto', blocks: [{ ruby: [2] }] }),
      parseLyrics
    } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onDraftChange: (draft) => onDirty(lyricsUnsaved(draft, currentSong.has_lyrics)) }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    await typeLyrics('星\n空')
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    expect(parseLyrics).toHaveBeenLastCalledWith('星\n空', 'ja', false, 'auto')
    await typeLyrics('星ほし\n호시')
    const rubyInput = findElement(harness.tree, (element) => element.type === Checkbox.Line)
    expect(rubyInput?.props.checked).toBe(false)
  })
})

describe('만들기를 막은 이유', () => {
  const reason = '이미 이 설정으로 만들어져 있습니다.'
  async function open(submitBlocked: string | null, onMake: () => Promise<void>): Promise<void> {
    harness!.unmount()
    currentSong = { ...song, status: { ...song.status, alignment: 'ready' } }
    const api = { getLyricsEditor: vi.fn().mockResolvedValue({ text: '가사', language: 'ko', ruby: false, format: 'auto', blocks: [{ ruby: [] }] }), parseLyrics: vi.fn().mockResolvedValue(parsed), saveLyricsEditor: save } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake, submitLabel: '만들기', submitBlocked, reuseSavedForMake: true }))
    await harness.flush(); await vi.advanceTimersByTimeAsync(180); await harness.flush()
  }

  it('꺼진 [저장된 가사로 만들기]와 [만들기]에 이유를 달고 화면 글로는 두지 않는다', async () => {
    const onMake = vi.fn(async () => {})
    await open(reason, onMake)
    const saved = button(harness!.tree, '저장된 가사로 만들기')!
    expect(saved.props).toMatchObject({ disabled: true, reason })
    ;(saved.props.onClick as () => void)(); await harness!.flush()
    expect(onMake).not.toHaveBeenCalled()
    await typeLyrics('가사 고침')
    expect(button(harness!.tree, '만들기')?.props).toMatchObject({ disabled: true, reason })
    expect(findElement(harness!.tree, (item) => item.props.children === reason)).toBeUndefined()
  })

  it('루비 확인 단계의 꺼진 [만들기]에도 이유를 단다', async () => {
    harness!.unmount()
    const onMake = vi.fn(async () => {})
    const group = { kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 2, uncertain: false, reading: 2 }
    const japanese: ParsedLyrics = { ...parsed, format: 'three_line', ruby: true, blocks: [{ ...parsed.blocks[0], original: '星ほし', pronunciation: '호시', ruby: [group] }] }
    const api = { getLyricsEditor: vi.fn().mockResolvedValue({ text: '星ほし\n호시', language: 'ja', ruby: true, format: 'auto', blocks: [] }), parseLyrics: vi.fn().mockResolvedValue(japanese), saveLyricsEditor: save } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake, submitLabel: '만들기', submitBlocked: reason }))
    await harness.flush(); await vi.advanceTimersByTimeAsync(180); await harness.flush()
    ;(button(harness.tree, '다음')!.props.onClick as () => void)(); await harness.flush()
    expect(findElement(harness.tree, (item) => item.type === RubyHowTo)).toBeDefined()
    expect(button(harness.tree, '만들기')?.props).toMatchObject({ disabled: true, reason })
  })

  it('막은 이유가 없으면 저장된 가사로 바로 만든다', async () => {
    const onMake = vi.fn(async () => {})
    await open(null, onMake)
    const saved = button(harness!.tree, '저장된 가사로 만들기')!
    expect(saved.props).toMatchObject({ disabled: false, reason: null })
    ;(saved.props.onClick as () => void)(); await harness!.flush()
    expect(onMake).toHaveBeenCalledOnce()
  })
})

describe('가사 입력 미리보기', () => {
  const articles = (tree: ReactNode): Element[] => { const found: Element[] = []; findElement(tree, (item) => { if (item.type === 'article') found.push(item); return false }); return found }
  const text = (tree: ReactNode, value: string): Element | undefined => findElement(tree, (item) => item.props.children === value)
  const box = () => findElement(harness!.tree, (item) => item.props['data-lyrics-preview'] === true)!

  it('입력을 다시 나누는 동안 이전 블록을 그대로 보이고, 나눈 뒤 바꾼다', async () => {
    harness!.unmount()
    const second: ParsedLyrics = { ...parsed, blocks: [parsed.blocks[0], { ...parsed.blocks[0], number: 2, original: '새 줄' }] }
    const parseLyrics = vi.fn().mockResolvedValueOnce(parsed).mockResolvedValueOnce(second).mockResolvedValueOnce({ ...parsed, blocks: [] })
    const api = { getLyricsEditor: vi.fn().mockResolvedValue({ text: '가사', language: 'ko', ruby: false, blocks: [{ ruby: [] }] }), parseLyrics } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song, busy: false, visible: true, onSaved: () => {}, onMake: async () => {} }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180); await harness.flush()
    expect(articles(harness.tree)).toHaveLength(1)
    ;(input(harness.tree).props.onChange as (event: object) => void)({ target: { value: '가사\n새 줄' } })
    await harness.flush()
    expect(articles(harness.tree)).toHaveLength(1)
    expect(button(harness.tree, '저장하고 정렬')?.props.disabled).toBe(true)
    await vi.advanceTimersByTimeAsync(180); await harness.flush()
    expect(articles(harness.tree)).toHaveLength(2)
    expect(button(harness.tree, '저장하고 정렬')?.props.disabled).toBe(false)
    await typeLyrics('')
    expect(articles(harness.tree)).toHaveLength(0)
    expect(findElement(box().props.children as ReactNode, () => true)).toBeUndefined()
    expect(findElement(harness.tree, (item) => item.type === 'p' && Array.isArray(item.props.children) && String(item.props.children.join('')).startsWith('총 '))).toBeUndefined()
  })

  it('루비 처리 중 입력해도 다시 나누는 동안 다음 버튼을 그대로 두고 비활성만 한다', async () => {
    harness!.unmount()
    currentSong = { ...song, make_settings: { ...song.make_settings, lyrics_lang: 'ja' } }
    const japanese: ParsedLyrics = { ...parsed, format: 'three_line', ruby: true, blocks: [{ ...parsed.blocks[0], original: '星ほし', pronunciation: '호시', ruby: [{ kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 2, uncertain: false, reading: 2 }] }] }
    const api = { getLyricsEditor: vi.fn().mockResolvedValue({ text: '星ほし\n호시', language: 'ja', ruby: true, format: 'auto', blocks: [{ ruby: [2] }] }), parseLyrics: vi.fn().mockResolvedValue(japanese) } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {} }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180); await harness.flush()
    expect(button(harness.tree, '다음')?.props.disabled).toBe(false)
    ;(input(harness.tree).props.onChange as (event: object) => void)({ target: { value: '星ほし\n호시\n별' } })
    await harness.flush()
    expect(button(harness.tree, '다음')?.props.disabled).toBe(true)
    expect(button(harness.tree, '저장하고 정렬')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(180); await harness.flush()
    expect(button(harness.tree, '다음')?.props.disabled).toBe(false)
  })

  it('입력이 모두 지워질 줄뿐이면 따로 알리고, 나누기에 실패하면 이전 블록을 흐리게 둔다', async () => {
    harness!.unmount()
    const parseLyrics = vi.fn().mockResolvedValueOnce(parsed).mockRejectedValueOnce(new Error('연결 끊김')).mockResolvedValueOnce({ ...parsed, blocks: [], removed_sections: 1 })
    const api = { getLyricsEditor: vi.fn().mockResolvedValue({ text: '가사', language: 'ko', ruby: false, blocks: [{ ruby: [] }] }), parseLyrics } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song, busy: false, visible: true, onSaved: () => {}, onMake: async () => {} }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180); await harness.flush()
    expect(box().props.className).not.toContain('opacity-50')
    await typeLyrics('가사 고침')
    expect(articles(harness.tree)).toHaveLength(1)
    expect(box().props.className).toContain('opacity-50')
    await typeLyrics('[Chorus]')
    expect(box().props.className).not.toContain('opacity-50')
    expect(text(harness.tree, '표시할 가사가 없습니다.')).toBeDefined()
  })

  it('언어는 한국어·영어·일본어 순서로 고르고 중국어는 없다', async () => {
    await harness!.flush()
    expect(byId(harness!.tree, 'lyrics-language').props.options).toBe(LYRICS_LANGUAGES)
    expect(LYRICS_LANGUAGES.map((option) => [option.value, option.label])).toEqual([['ko', '한국어'], ['en', '영어'], ['ja', '일본어']])
  })
})

describe('가사 파일 불러오기', () => {
  const alert = (): unknown => findElement(harness!.tree, (item) => item.props.role === 'alert')?.props.children
  async function load(): Promise<void> {
    ;(findElement(harness!.tree, (item) => item.type === IconAction && item.props.label === '파일에서 불러오기')!.props.onClick as () => void)()
    await harness!.flush(); await harness!.flush()
  }
  it('고른 텍스트 파일을 사이드카로 읽어 입력을 바꾸고, 앞선 오류를 지운다', async () => {
    await harness!.flush()
    openFile.mockResolvedValue('/docs/새 가사.txt')
    readLyricsFile.mockRejectedValueOnce(new ApiError(400, '가사 파일을 UTF-8로 읽을 수 없습니다: 새 가사.txt'))
    await load()
    expect(openFile).toHaveBeenCalledExactlyOnceWith({ title: '가사 파일 선택', filters: [{ name: '텍스트 파일', extensions: ['txt'] }] })
    expect(readLyricsFile).toHaveBeenCalledExactlyOnceWith('/docs/새 가사.txt')
    expect(alert()).toBe('가사 파일을 UTF-8로 읽을 수 없습니다: 새 가사.txt')
    expect(input(harness!.tree).props.value).toBe('이전 가사')
    readLyricsFile.mockResolvedValueOnce({ text: '파일 가사' })
    await load()
    expect(input(harness!.tree).props.value).toBe('파일 가사')
    expect(alert()).toBeUndefined()
    expect(onDirty).toHaveBeenLastCalledWith(true)
  })
  it('파일 고르기를 취소하면 아무것도 바꾸지 않고, 이유를 모르는 실패는 기본 문구로 알린다', async () => {
    await harness!.flush()
    openFile.mockResolvedValue('/docs/새 가사.txt')
    readLyricsFile.mockRejectedValueOnce(new Error('network'))
    await load()
    expect(alert()).toBe('가사 파일을 읽지 못했습니다.')
    openFile.mockResolvedValue(null)
    await load()
    expect(readLyricsFile).toHaveBeenCalledTimes(1)
    expect(input(harness!.tree).props.value).toBe('이전 가사')
    expect(alert()).toBe('가사 파일을 읽지 못했습니다.')
  })
})

describe('루비 사용법 애니메이션 조작', () => {
  it('누르면 일시정지·재생하고, 3회가 끝나면 다시 보기로 처음부터 돌린다', async () => {
    harness!.unmount()
    const how = new HookHarness(() => RubyHowTo())
    await how.flush()
    const control = () => findElement(how.tree, (item) => item.type === IconAction)!
    const animated = () => { const found: Element[] = []; findElement(how.tree, (item) => { if (typeof item.props.className === 'string' && item.props.className.includes('animate-[')) found.push(item); return false }); return found }
    const svgKey = () => findElement(how.tree, (item) => item.type === 'svg')!.key
    expect(animated()).toHaveLength(3)
    for (const item of animated()) expect(item.props.className).toMatch(/animate-\[ruby-howto-[a-z]+_4\.8s_[a-z-]+_3\] motion-reduce:animate-none/)
    expect(control().props.label).toBe('사용법 애니메이션 일시정지')
    expect(control().props).toMatchObject({ icon: 'pause', dense: true })
    expect(findElement(how.tree, (item) => item.type === 'span' && String(item.props.className).includes('motion-reduce:hidden') && findElement(item.props.children as ReactNode, (child) => child.type === IconAction) !== undefined)).toBeDefined()
    ;(control().props.onClick as () => void)(); await how.flush()
    expect(control().props.label).toBe('사용법 애니메이션 재생')
    for (const item of animated()) expect(item.props.className).toContain('[animation-play-state:paused]')
    ;(control().props.onClick as () => void)(); await how.flush()
    expect(control().props.label).toBe('사용법 애니메이션 일시정지')
    for (const item of animated()) expect(item.props.className).not.toContain('paused')
    const firstKey = svgKey()
    const cursor = findElement(how.tree, (item) => item.props['data-cursor'] === true)!
    ;(cursor.props.onAnimationEnd as () => void)(); await how.flush()
    expect(control().props.label).toBe('사용법 애니메이션 다시 보기')
    expect(animated()).toHaveLength(0)
    expect(findElement(how.tree, (item) => item.props['data-frame'] === 'after')!.props.opacity).toBe(0)
    expect(findElement(how.tree, (item) => item.props['data-cursor'] === true)!.props.style).toEqual({ transform: 'translate(96px, 64px)' })
    ;(control().props.onClick as () => void)(); await how.flush()
    expect(control().props.label).toBe('사용법 애니메이션 일시정지')
    expect(svgKey()).not.toBe(firstKey)
    expect(animated()).toHaveLength(3)
    how.unmount()
  })
})
