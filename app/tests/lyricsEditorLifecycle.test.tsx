import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { Checkbox, Modal, Textarea } from '@thewrong/ui'
import type { Api, ParsedLyrics, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))

import { LyricsEditor } from '@/features/songs/LyricsEditor'

const song: Song = {
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: true, job: null,
  background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 },
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
}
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
let onDirty: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  currentSong = song
  save = vi.fn().mockResolvedValue(song)
  onDirty = vi.fn()
  const api = {
    getLyricsEditor: vi.fn().mockResolvedValue({ text: '이전 가사', language: 'ko', ruby: false, blocks: [{ ruby: [] }] }),
    parseLyrics: vi.fn().mockResolvedValue(parsed),
    saveLyricsEditor: save
  } as unknown as Api
  harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onDirtyChange: onDirty }))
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
    expect(findElement(harness!.tree, (item) => item.type === Modal)?.props.isOpen).toBe(false)
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0][1]).toMatchObject({ text: '새 가사' })
    finish(song)
    await harness!.flush()
    await typeLyrics('')
    ;(button(harness!.tree, '저장된 가사 지우기')!.props.onClick as () => void)()
    await harness!.flush()
    expect(findElement(harness!.tree, (item) => item.type === Modal)?.props.isOpen).toBe(true)
  })

  it('지우기 확인 중에는 이전 저장 콜백이 저장을 시작하지 않는다', async () => {
    await harness!.flush()
    await typeLyrics('새 가사')
    const previousSave = button(harness!.tree, '저장하고 정렬')!
    await typeLyrics('')
    ;(button(harness!.tree, '저장된 가사 지우기')!.props.onClick as () => void)()
    await harness!.flush()
    expect(findElement(harness!.tree, (item) => item.type === Modal)?.props.isOpen).toBe(true)
    ;(previousSave.props.onClick as () => void)()
    await harness!.flush()
    expect(save).not.toHaveBeenCalled()
    expect(findElement(harness!.tree, (item) => item.type === Modal)?.props.isOpen).toBe(true)
  })

  it('가사 저장 후 수정 표시가 사라진다', async () => {
    await harness!.flush()
    await typeLyrics('새 가사')
    await saveLyrics()
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0][1]).toEqual({ text: '새 가사', language: 'ko', ruby: false, format: 'auto', blocks: [{ ruby: [] }] })
    expect(onDirty).toHaveBeenLastCalledWith(false)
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
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onDirtyChange: onDirty }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    ;(button(harness.tree, '다음 · 루비 확인')!.props.onClick as () => void)()
    await harness.flush()
    ;(button(harness.tree, '저장하고 정렬')!.props.onClick as () => void)()
    await harness.flush()
    currentSong = { ...currentSong, status: { ...currentSong.status, alignment: 'ready' } }
    harness.rerender()
    await harness.flush()
    expect(onDirty).toHaveBeenLastCalledWith(false)
  })

  it('확인하지 않은 루비 추정이 남아도 넘어갈 수 있고, 한 번만 묻고 추정대로 저장한다', async () => {
    harness!.unmount()
    currentSong = { ...song, has_lyrics: false, make_settings: { ...song.make_settings, lyrics_lang: 'ja' } }
    const group = { kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 2, uncertain: true, reading: 2 }
    const japanese: ParsedLyrics = {
      ...parsed, format: 'three_line', ruby: true,
      blocks: [{ ...parsed.blocks[0], original: '星ほし', pronunciation: '호시', ruby: [group] }, { ...parsed.blocks[0], number: 2, original: '星ほし', pronunciation: '호시', ruby: [group] }]
    }
    const saveLyricsEditor = vi.fn().mockResolvedValue(currentSong)
    const api = {
      getLyricsEditor: vi.fn().mockResolvedValue({ text: '星ほし\n호시\n\n星ほし\n호시', language: 'ja', ruby: true, format: 'auto', blocks: [] }),
      parseLyrics: vi.fn().mockResolvedValue(japanese),
      saveLyricsEditor
    } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {} }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    ;(button(harness.tree, '다음 · 루비 확인')!.props.onClick as () => void)()
    await harness.flush()
    const submit = button(harness.tree, '저장하고 정렬')!
    expect(submit.props.disabled).toBe(false)
    ;(submit.props.onClick as () => void)()
    await harness.flush()
    expect(findElement(harness.tree, (item) => item.type === Modal)?.props.isOpen).toBe(true)
    expect(saveLyricsEditor).not.toHaveBeenCalled()
    const dialog = findElement(harness.tree, (item) => item.type === Modal)!
    ;(button(dialog.props.footer as ReactNode, '그대로 쓰고 저장하고 정렬')!.props.onClick as () => void)()
    await harness.flush(); await harness.flush()
    expect(saveLyricsEditor).toHaveBeenCalledOnce()
    expect(saveLyricsEditor.mock.calls[0][1]).toMatchObject({ ruby: true, blocks: [{ ruby: [2] }, { ruby: [2] }] })
  })

  it('추정대로 전부 확정하면 확인 필요가 0이 되고 묻지 않고 저장한다', async () => {
    harness!.unmount()
    currentSong = { ...song, has_lyrics: false, make_settings: { ...song.make_settings, lyrics_lang: 'ja' } }
    const group = { kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 2, uncertain: true, reading: 2 }
    const japanese: ParsedLyrics = { ...parsed, format: 'three_line', ruby: true, blocks: [{ ...parsed.blocks[0], original: '星ほし', pronunciation: '호시', ruby: [group] }] }
    const saveLyricsEditor = vi.fn().mockResolvedValue(currentSong)
    const api = {
      getLyricsEditor: vi.fn().mockResolvedValue({ text: '星ほし\n호시', language: 'ja', ruby: true, format: 'auto', blocks: [] }),
      parseLyrics: vi.fn().mockResolvedValue(japanese),
      saveLyricsEditor
    } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {} }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    ;(button(harness.tree, '다음 · 루비 확인')!.props.onClick as () => void)()
    await harness.flush()
    ;(button(harness.tree, '추정대로 전부 확정')!.props.onClick as () => void)()
    await harness.flush()
    expect(findElement(harness.tree, (item) => item.props.children?.[0] === '확인 필요 ' && item.props.children?.[1] === 0)).toBeDefined()
    ;(button(harness.tree, '저장하고 정렬')!.props.onClick as () => void)()
    await harness.flush(); await harness.flush()
    expect(saveLyricsEditor).toHaveBeenCalledOnce()
  })

  it.each([{ blocks: [] }, { blocks: [{ ruby: [] }, { ruby: [] }] }])('복원할 결정의 개수가 다르면 저장된 상태로 표시하지 않는다: %j', async ({ blocks }) => {
    harness!.unmount()
    currentSong = { ...song, status: { ...song.status, alignment: 'ready' } }
    const api = {
      getLyricsEditor: vi.fn().mockResolvedValue({ text: '현재 가사', language: 'ko', ruby: false, format: 'auto', blocks }),
      parseLyrics: vi.fn().mockResolvedValue(parsed)
    } as unknown as Api
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onDirtyChange: onDirty }))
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
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onDirtyChange: onDirty }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    expect(byId(harness.tree, 'lyrics-format').props.value).toBe('three_line')
    expect(findElement(harness.tree, (element) => element.type === 'label' && element.props.htmlFor === 'lyrics-format')?.props.children).toBe('가사 형식')
    expect(byId(harness.tree, 'lyrics-format').props.options).toEqual([
      { value: 'auto', label: '자동 판별' }, { value: 'three_line', label: '원문·발음·번역 세 줄' }, { value: 'lines', label: '한 줄이 한 블록' }
    ])
    expect(parseLyrics).toHaveBeenLastCalledWith('星\nhoshi', 'ja', false, 'three_line')
    expect(button(harness.tree, '타이밍으로')).toBeUndefined()
    ;(byId(harness.tree, 'lyrics-format').props.onChange as (value: string) => void)('three_line')
    await harness.flush()
    expect(button(harness.tree, '타이밍으로')).toBeUndefined()
    ;(button(harness.tree, '저장하고 정렬')!.props.onClick as () => void)()
    await harness.flush()
    expect(saveLyricsEditor.mock.calls[0][1]).toEqual({ text: '星\nhoshi', language: 'ja', ruby: false, format: 'three_line', blocks: [{ ruby: [] }] })
  })

  it('형식이 한 줄로 바뀌거나 언어를 바꾸면 루비 선택을 끄고 자동 표기를 보여 준다', async () => {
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
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onDirtyChange: onDirty }))
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    const summary = () => findElement(harness!.tree, (element) => element.type === 'p' && Array.isArray(element.props.children) && element.props.children.includes('자동: '))
    const rubyInput = () => findElement(harness!.tree, (element) => element.type === Checkbox.Line)
    expect(summary()).toBeDefined()
    expect(rubyInput()?.props.checked).toBe(true)
    ;(byId(harness.tree, 'lyrics-format').props.onChange as (value: string) => void)('lines')
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    expect(summary()).toBeUndefined()
    expect(rubyInput()).toBeUndefined()
    expect(parseLyrics).toHaveBeenLastCalledWith('星ほし\n호시', 'ja', false, 'lines')
    ;(byId(harness.tree, 'lyrics-format').props.onChange as (value: string) => void)('three_line')
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    expect(rubyInput()?.props.checked).toBe(false)
    ;(rubyInput()!.props.onChange as (event: object) => void)({ target: { checked: true } })
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    expect(rubyInput()?.props.checked).toBe(true)
    ;(byId(harness.tree, 'lyrics-language').props.onChange as (value: string) => void)('ko')
    await harness.flush()
    await vi.advanceTimersByTimeAsync(180)
    await harness.flush()
    expect(findElement(harness.tree, (element) => element.props.id === 'lyrics-format')).toBeUndefined()
    expect(parseLyrics).toHaveBeenLastCalledWith('星ほし\n호시', 'ko', false, 'auto')
    ;(byId(harness.tree, 'lyrics-language').props.onChange as (value: string) => void)('ja')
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
    harness = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onDirtyChange: onDirty }))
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
