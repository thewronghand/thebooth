import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import type { Api, LyricsEditorState, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

const confirmations = vi.hoisted(() => vi.fn())
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))
vi.mock('@/components/useConfirm', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/components/useConfirm')>()
  return { ...original, useConfirm: () => {
    const value = original.useConfirm()
    return { ...value, confirm: (options: Parameters<typeof value.confirm>[0]) => { confirmations(options); return value.confirm(options) } }
  } }
})
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))
vi.mock('@/hooks/useJob', () => ({ useJob: () => ({ snapshot: null, error: null }) }))

import { IconAction } from '@/features/songs/IconAction'
import { LyricsEditor } from '@/features/songs/LyricsEditor'
import { songOf, songSource } from './fixtures'

const song: Song = songOf({
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null,
  background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 }),
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
})
let parent: HookHarness | undefined
let screen: HookHarness | undefined
let lyrics: HookHarness | undefined
let visible = true
let busy = false
const trashSong = vi.fn()

beforeEach(() => {
  confirmations.mockClear()
  trashSong.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal('window', { setTimeout, clearTimeout, thebooth: { trashSong } })
})
afterEach(() => { lyrics?.unmount(); screen?.unmount(); parent?.unmount(); lyrics = undefined; screen = undefined; parent = undefined; visible = true; busy = false; vi.unstubAllGlobals(); vi.useRealTimers() })

function element(tree: ReactNode, predicate: (item: Element) => boolean): Element {
  const result = findElement(tree, predicate)
  if (!result) throw new Error('화면 요소를 찾지 못했습니다.')
  return result
}
function button(tree: ReactNode, name: string): Element {
  return element(tree, (item) => item.props.children === name && typeof item.props.onClick === 'function')
}
function dialog(tree: ReactNode): Element { return element(tree, (item) => item.type === Modal) }
function action(tree: ReactNode, name: string): Element { return button(dialog(tree).props.footer as ReactNode, name) }
function click(item: Element): void { (item.props.onClick as () => void)() }
function inputChange(tree: ReactNode, id: string, value: string): void {
  const input = element(tree, (item) => item.props.id === id)
  ;(input.props.onChange as (event: object) => void)({ target: { value } })
}
function dismiss(tree: ReactNode, kind: '취소' | 'ESC'): void {
  if (kind === '취소') click(action(tree, '취소'))
  else (dialog(tree).props.onClose as () => void)()
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

async function mountLyrics(saveLyricsEditor = vi.fn().mockResolvedValue(song), readLyricsFile = vi.fn()): Promise<void> {
  const api = {
    getLyricsEditor: async () => ({ text: '', language: 'ko', format: 'auto', ruby: false, blocks: [] }),
    parseLyrics: async () => ({ blocks: [], format: 'lines', ruby: false, removed_sections: 0, removed_notes: 0 }),
    saveLyricsEditor, readLyricsFile
  } as unknown as Api
  screen = new HookHarness(() => LyricsEditor({ api, song, busy, visible, onSaved: () => {}, onMake: async () => {} }))
  await screen.flush()
}

describe('저장된 가사 지우기 확인', () => {
  it.each(['취소', 'ESC'] as const)('%s 후에는 저장하지 않고 확인하면 빈 가사를 한 번 저장한다', async (kind) => {
    const save = vi.fn().mockResolvedValue(song)
    await mountLyrics(save)
    click(button(screen!.tree, '저장된 가사 지우기'))
    await screen!.flush()
    expect(dialog(screen!.tree).props.open).toBe(true)
    expect(dialog(screen!.tree).props.children).toMatchObject({ props: { children: '저장된 가사와 정렬 결과를 지울까요?' } })
    dismiss(screen!.tree, kind)
    await screen!.flush()
    expect(save).not.toHaveBeenCalled()
    click(button(screen!.tree, '저장된 가사 지우기'))
    await screen!.flush()
    click(action(screen!.tree, '지우기'))
    await screen!.flush()
    expect(save).toHaveBeenCalledOnce()
    expect(save).toHaveBeenCalledWith(song.id, { text: '', language: 'ko', ruby: false, format: 'auto', blocks: [] })
  })

  it('중복 클릭과 저장 API 대기 중의 이전 콜백은 새 요청을 열지 않는다', async () => {
    const result = deferred<Song>()
    const save = vi.fn(() => result.promise)
    await mountLyrics(save)
    const trigger = button(screen!.tree, '저장된 가사 지우기')
    click(trigger); click(trigger)
    await screen!.flush()
    expect(confirmations).toHaveBeenCalledOnce()
    click(action(screen!.tree, '지우기'))
    await screen!.flush()
    expect(save).toHaveBeenCalledOnce()
    click(trigger)
    await screen!.flush()
    expect(confirmations).toHaveBeenCalledOnce()
    expect(dialog(screen!.tree).props.open).toBe(false)
    result.resolve(song)
    await screen!.flush()
  })

  it('저장하고 정렬을 연달아 눌러도 저장은 한 번만 요청한다', async () => {
    const result = deferred<Song>()
    const save = vi.fn(() => result.promise)
    const block = { number: 1, original: '시험 가사 한 줄', pronunciation: '', translation: null, ruby: [], syllables: 7, pronunciation_syllables: 0, error: null }
    const api = {
      getLyricsEditor: async () => ({ text: '', language: 'ko', format: 'auto', ruby: false, blocks: [] }),
      parseLyrics: async () => ({ blocks: [block], format: 'lines', ruby: false, removed_sections: 0, removed_notes: 0 }),
      saveLyricsEditor: save
    } as unknown as Api
    screen = new HookHarness(() => LyricsEditor({ api, song, busy, visible, onSaved: () => {}, onMake: async () => {} }))
    await screen.flush()
    inputChange(screen!.tree, 'lyrics-text', '시험 가사 한 줄')
    await new Promise((resolve) => setTimeout(resolve, 250))
    await screen!.flush()
    const trigger = button(screen!.tree, '저장하고 정렬')
    click(trigger); click(trigger)
    await screen!.flush()
    expect(save).toHaveBeenCalledOnce()
    result.resolve(song)
    await screen!.flush()
  })

  it('숨겨진 가사 화면에서는 확인을 열지 않는다', async () => {
    visible = false
    const save = vi.fn()
    await mountLyrics(save)
    click(button(screen!.tree, '저장된 가사 지우기'))
    await screen!.flush()
    expect(confirmations).not.toHaveBeenCalled()
    expect(dialog(screen!.tree).props.open).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('작업 중에는 가사 지우기를 시작하지 않는다', async () => {
    busy = true
    const save = vi.fn()
    await mountLyrics(save)
    click(button(screen!.tree, '저장된 가사 지우기'))
    await screen!.flush()
    expect(confirmations).not.toHaveBeenCalled()
    expect(dialog(screen!.tree).props.open).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it.each(['숨김', '작업 시작', '가사 변경'] as const)('확인 중 %s 상태가 되면 가사 지우기를 취소한다', async (change) => {
    const save = vi.fn()
    await mountLyrics(save)
    click(button(screen!.tree, '저장된 가사 지우기'))
    await screen!.flush()
    expect(dialog(screen!.tree).props.open).toBe(true)
    if (change === '숨김') { visible = false; screen!.rerender() }
    if (change === '작업 시작') { busy = true; screen!.rerender() }
    if (change === '가사 변경') inputChange(screen!.tree, 'lyrics-text', '새 가사')
    await screen!.flush()
    expect(dialog(screen!.tree).props.open).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('확인 중 서버가 가사 삭제를 반영하면 지우기 요청을 취소한다', async () => {
    let currentSong = song
    const save = vi.fn()
    const api = { getLyricsEditor: async () => ({ text: '', language: 'ko', format: 'auto', ruby: false, blocks: [] }), saveLyricsEditor: save } as unknown as Api
    screen = new HookHarness(() => LyricsEditor({ api, song: currentSong, busy: false, visible: true, onSaved: () => {}, onMake: async () => {} }))
    await screen.flush()
    click(button(screen.tree, '저장된 가사 지우기'))
    await screen.flush()
    currentSong = { ...song, has_lyrics: false }
    screen.rerender()
    await screen.flush()
    expect(dialog(screen.tree).props.open).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('확인 중 처리 엔진 연결이 바뀌면 이전 연결의 요청을 취소한다', async () => {
    const load = deferred<LyricsEditorState>()
    const save = vi.fn()
    let api = { getLyricsEditor: async () => ({ text: '', language: 'ko', format: 'auto', ruby: false, blocks: [] }), saveLyricsEditor: save } as unknown as Api
    screen = new HookHarness(() => LyricsEditor({ api, song, busy: false, visible: true, onSaved: () => {}, onMake: async () => {} }))
    await screen.flush()
    click(button(screen.tree, '저장된 가사 지우기'))
    await screen.flush()
    api = { ...api, getLyricsEditor: () => load.promise }
    screen.rerender()
    await screen.flush()
    expect(dialog(screen.tree).props.open).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it.each<[string, LyricsEditorState]>([
    ['언어', { text: '', language: 'en', format: 'auto', ruby: false, blocks: [] }],
    ['형식', { text: '', language: 'ko', format: 'lines', ruby: false, blocks: [] }]
  ])('확인 중 먼저 시작한 서버 조회가 %s 값을 바꾸면 지우기를 취소한다', async (_label, updated) => {
    const load = deferred<LyricsEditorState>()
    const save = vi.fn()
    let api = { getLyricsEditor: async () => ({ text: '', language: 'ko', format: 'auto', ruby: false, blocks: [] }), saveLyricsEditor: save } as unknown as Api
    screen = new HookHarness(() => LyricsEditor({ api, song, busy: false, visible: true, onSaved: () => {}, onMake: async () => {} }))
    await screen.flush()
    api = { ...api, getLyricsEditor: () => load.promise }
    screen.rerender()
    await screen.flush()
    click(button(screen.tree, '저장된 가사 지우기'))
    await screen.flush()
    expect(dialog(screen.tree).props.open).toBe(true)
    load.resolve(updated)
    await screen.flush()
    expect(dialog(screen.tree).props.open).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('확인 중 먼저 시작한 파일 읽기가 끝나면 지우기를 취소한다', async () => {
    const file = deferred<{ text: string }>()
    const save = vi.fn()
    Object.assign(window, { thebooth: { openFile: async () => '/docs/song.txt' } })
    await mountLyrics(save, vi.fn(() => file.promise))
    click(element(screen!.tree, (item) => item.type === IconAction && item.props.label === '파일에서 불러오기'))
    click(button(screen!.tree, '저장된 가사 지우기'))
    await screen!.flush()
    expect(dialog(screen!.tree).props.open).toBe(true)
    file.resolve({ text: '새 가사' })
    await screen!.flush()
    expect(dialog(screen!.tree).props.open).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })
})
