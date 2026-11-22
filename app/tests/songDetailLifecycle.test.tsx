import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { Api, Song, TimingBlock } from '@/lib/api'
import type { JobEventsState } from '@/lib/jobEvents'
import { useJob } from '@/hooks/useJob'
import { subscribeJobStream } from '@/lib/jobStream'
import { snapshot } from './fixtures'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))
vi.mock('@/lib/sidecarContext', () => ({ useSidecar: () => ({ status: 'ready', baseUrl: 'http://127.0.0.1:12345', token: 'token' }) }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))

import { SongDetail } from '@/features/songs/SongDetail'
import { EditorScreen } from '@/features/editor/EditorScreen'
import { Timeline } from '@/features/editor/Timeline'
import { SongJobProgress } from '@/features/songs/SongJobProgress'

class FakeEventSource {
  static CLOSED = 2
  static instances: FakeEventSource[] = []
  readyState = 1
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  listeners = new Map<string, (event: { data: string; lastEventId: string }) => void>()
  close = vi.fn(() => { this.readyState = FakeEventSource.CLOSED })
  constructor(public url: string) { FakeEventSource.instances.push(this) }
  addEventListener(name: string, listener: (event: { data: string; lastEventId: string }) => void): void { this.listeners.set(name, listener) }
  emit(name: string, data: object, lastEventId = '1'): void { this.listeners.get(name)?.({ data: JSON.stringify(data), lastEventId }) }
}

const base = 'http://127.0.0.1:12345'
const initial: Song = {
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'stale' }, has_lyrics: true, job: null,
  background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 },
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
}
const running = (id: string): Song => ({ ...initial, job: { job_id: id, kind: 'make', status: 'running' } })
const ready = (id: string): Song => ({ ...initial, status: { ...initial.status, alignment: 'ready' }, last_job: snapshot({ id, status: 'done' }) })
const getSongValue = (tree: ReactNode): Song => {
  const editor = findElement(tree, (element) => typeof element.type === 'function' && 'song' in element.props)
  if (!editor) throw new Error('곡 편집기가 없습니다.')
  return editor.props.song as Song
}
const editorElement = (parent: HookHarness): Element => {
  const element = findElement(parent.tree, (item) => typeof item.type === 'function' && 'song' in item.props)
  if (!element) throw new Error('곡 편집기가 없습니다.')
  return element
}
const renderEditor = (parent: HookHarness): ReactNode => {
  const element = editorElement(parent)
  return (element.type as (props: Record<string, unknown>) => ReactNode)(element.props)
}
const button = (tree: ReactNode, name: string): Element => {
  const element = findElement(tree, (item) => item.props.children === name && typeof item.props.onClick === 'function')
  if (!element) throw new Error(`버튼이 없습니다: ${name}`)
  return element
}
const lyricsProps = (tree: ReactNode): Record<string, unknown> => {
  const element = findElement(tree, (item) => typeof item.type === 'function' && 'onChanged' in item.props && 'onMake' in item.props)
  if (!element) throw new Error('가사 편집기가 없습니다.')
  return element.props
}
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

let parent: HookHarness | undefined
let editor: HookHarness | undefined
let extra: (() => void) | undefined
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, clearTimeout, setInterval, clearInterval })
  vi.stubGlobal('EventSource', FakeEventSource)
})
afterEach(() => {
  editor?.unmount(); parent?.unmount(); extra?.()
  editor = undefined; parent = undefined; extra = undefined
  FakeEventSource.instances = []
  vi.unstubAllGlobals(); vi.useRealTimers()
})

async function mount(getSong: () => Promise<Song>, makeSong?: () => Promise<{ job_id: string }>, visible = true): Promise<void> {
  const api = { getSong, makeSong } as unknown as Api
  parent = new HookHarness(() => SongDetail({ api, id: initial.id, visible, onBack: () => {}, onPrepare: () => {}, onDeleted: () => {} }))
  await parent.flush()
  editor = new HookHarness(() => renderEditor(parent!))
  await editor.flush()
}

async function sync(): Promise<void> {
  await editor!.flush()
  await parent!.flush()
  editor!.rerender()
  await editor!.flush()
  await parent!.flush()
}

describe('곡 상세의 작업 완료와 곡 상태 동기화', () => {
  it('proxy 완료는 마지막 내보내기를 보존하고 편집 중 타이밍을 다시 조회하지 않는다', async () => {
    vi.stubGlobal('window', { innerHeight: 760, innerWidth: 1200, setTimeout, clearTimeout, setInterval, clearInterval, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) })
    const exportJob = snapshot({ id: 'export-1', kind: 'export', status: 'done', result: { variants: [{ paths: { mp3: '/tmp/output.mp3' } }] } })
    const proxy = snapshot({ id: 'proxy-1', kind: 'proxy', status: 'running', stage: 'proxy' })
    const runningSong: Song = { ...initial, source: { ...initial.source, video: true }, status: { ...initial.status, alignment: 'ready' }, preview_video: 'none', job: { job_id: 'proxy-1', kind: 'proxy', status: 'running' }, last_job: exportJob, last_proxy_job: proxy }
    const doneSong: Song = { ...runningSong, job: null, preview_video: 'ready', last_proxy_job: { ...proxy, status: 'done' } }
    const row: TimingBlock = { index: 0, key: 'a', occurrence: 0, text: '가', show: 1, hide: 3, modified: false, chars: [{ text: '가', start: 1.5, end: 2.5 }] }
    const timing = vi.fn().mockResolvedValue({ blocks: [row] })
    const getSong = vi.fn().mockResolvedValueOnce(runningSong).mockResolvedValue(doneSong)
    const api = { getSong, getEditorTiming: timing, getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }), audioUrl: () => '' } as unknown as Api
    parent = new HookHarness(() => SongDetail({ api, id: initial.id, visible: true, onBack: () => {}, onPrepare: () => {}, onDeleted: () => {} }))
    await parent.flush(); editor = new HookHarness(() => renderEditor(parent!)); await editor.flush()
    expect(findElement(editor.tree, (item) => item.type === SongJobProgress && (item.props.fallback as { id?: string } | null)?.id === 'export-1')).toBeDefined()
    ;(button(editor.tree, '편집기 열기').props.onClick as () => void)(); await editor.flush()
    const screen = new HookHarness(() => EditorScreen(findElement(editor!.tree, (item) => item.type === EditorScreen)!.props as unknown as Parameters<typeof EditorScreen>[0]))
    try {
      await screen.flush()
      const timeline = () => findElement(screen.tree, (item) => item.type === Timeline)!
      ;(timeline().props.onSelect as (index: number) => void)(0)
      ;(timeline().props.onChange as (block: TimingBlock) => void)({ ...row, chars: [{ ...row.chars[0], start: 1.6 }] })
      await screen.flush()
      expect(timing).toHaveBeenCalledTimes(1)
      FakeEventSource.instances[0].emit('done', { ...proxy, status: 'done' }, '2')
      await sync(); screen.rerender(); await screen.flush()
      expect(timing).toHaveBeenCalledTimes(1)
      expect(timeline().props.selected).toBe(0)
      expect(timeline().props.drafts).toHaveProperty('0')
    } finally { screen.unmount() }
  })
  it('탭 없이 가사 상태와 내보내기 버튼을 표시한다', async () => {
    await mount(async () => ({ ...initial, lyrics_block_count: 4 }))
    expect(findElement(editor!.tree, (item) => item.props['aria-label'] === '곡 상세')).toBeUndefined()
    expect(findElement(editor!.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes('가사 4줄 · 정렬 필요'))).toBeDefined()
    expect(button(editor!.tree, '내보내기…')).toBeDefined()
  })
  it.each([
    ['none', null, '정렬 필요'],
    ['stale', null, '정렬 필요'],
    ['none', 'failure', '정렬 실패']
  ] as const)('정렬 상태 %s와 마지막 결과 %s에 맞는 가사 상태를 표시한다', async (alignment, lastResult, label) => {
    await mount(async () => ({ ...initial, status: { ...initial.status, alignment }, lyrics_block_count: 4, last_alignment_result: lastResult }))
    expect(findElement(editor!.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes(`가사 4줄 · ${label}`))).toBeDefined()
  })
  it('마지막 기록이 없으면 이전 결과나 작업의 기록 링크를 대신 표시하지 않는다', async () => {
    const issue = { kind: 'alignment' as const, reason: 'partial', message: '이전 결과', suggestions: [], failed_blocks: [1], suspects: [], log_path: '/tmp/old.log' }
    await mount(async () => ({ ...initial, last_alignment_log: null, alignment_issues: issue, last_job: snapshot({ status: 'failed', detail: issue }) }))
    expect(findElement(editor!.tree, (item) => item.props.children === '정렬 기록 열기')).toBeUndefined()
  })
  it.each(['done', 'failed', 'cancelled'] as const)('구독 전에 공유 스트림이 이미 %s이면 현재 스냅샷을 읽고 곡을 다시 조회한다', async (status) => {
    extra = subscribeJobStream(base, 'token', 'job-1', () => {})
    FakeEventSource.instances[0].emit('status', snapshot({ status }))
    const result = status === 'done' ? ready('job-1') : { ...initial, last_job: snapshot({ status }) }
    const getSong = vi.fn().mockResolvedValueOnce(running('job-1')).mockResolvedValue(result)
    await mount(getSong)
    await sync()
    expect(getSong).toHaveBeenCalledTimes(2)
    expect(getSongValue(parent!.tree)).toEqual(result)
  })

  it('useJob의 알림도 이미 공유된 종료 스냅샷을 전달한다', async () => {
    extra = subscribeJobStream(base, 'token', 'job-1', () => {})
    FakeEventSource.instances[0].emit('status', snapshot({ status: 'done' }))
    const onUpdate = vi.fn<(state: JobEventsState) => void>()
    editor = new HookHarness(() => { useJob('job-1', onUpdate); return null })
    await editor.flush()
    expect(onUpdate).toHaveBeenCalledOnce()
    expect(onUpdate.mock.calls[0][0].snapshot?.status).toBe('done')
  })

  it('새 SSE 연결의 첫 스냅샷이 종료 상태여도 곡을 한 번 조회한다', async () => {
    const getSong = vi.fn().mockResolvedValueOnce(running('job-1')).mockResolvedValue(ready('job-1'))
    await mount(getSong)
    FakeEventSource.instances[0].emit('status', snapshot({ status: 'done' }))
    await sync()
    expect(getSong).toHaveBeenCalledTimes(2)
    expect(getSongValue(parent!.tree).status.alignment).toBe('ready')
  })

  it('작업 ID가 바뀌기 전에 새 작업의 종료 이벤트가 공유 스트림에 들어와도 다시 조회한다', async () => {
    extra = subscribeJobStream(base, 'token', 'job-2', () => {})
    FakeEventSource.instances[0].emit('status', snapshot({ id: 'job-2', status: 'running' }))
    const getSong = vi.fn().mockResolvedValueOnce(running('job-1')).mockResolvedValueOnce(running('job-2')).mockResolvedValue(ready('job-2'))
    await mount(getSong)
    ;(button(editor!.tree, '내보내기…').props.onClick as () => void)()
    await editor!.flush()
    FakeEventSource.instances[0].emit('done', snapshot({ id: 'job-2', status: 'done' }), '2')
    ;(lyricsProps(editor!.tree).onChanged as () => void)()
    await sync()
    await sync()
    expect(getSong).toHaveBeenCalledTimes(3)
    expect(getSongValue(parent!.tree).status.alignment).toBe('ready')
  })

  it('서버가 요청한 작업을 확인한 뒤 새로운 마지막 작업을 보고하면 그 작업을 구독한다', async () => {
    const getSong = vi.fn().mockResolvedValueOnce(initial).mockResolvedValueOnce(running('job-2')).mockResolvedValue(ready('job-3'))
    await mount(getSong, async () => ({ job_id: 'job-2' }))
    ;(button(editor!.tree, '내보내기…').props.onClick as () => void)()
    await editor!.flush()
    await (lyricsProps(editor!.tree).onMake as () => Promise<void>)()
    await sync()
    ;(lyricsProps(editor!.tree).onChanged as () => void)()
    await sync()
    await sync()
    expect(FakeEventSource.instances.some((source) => source.url.includes('/jobs/job-3/events'))).toBe(true)
  })

  it('작업 시작 직후 조회가 종료 후 조회보다 늦게 오면 종료 후 곡 상태를 유지한다', async () => {
    const beforeCompletion = deferred<Song>()
    const getSong = vi.fn().mockResolvedValueOnce(initial).mockImplementationOnce(() => beforeCompletion.promise).mockResolvedValue(ready('job-2'))
    await mount(getSong, async () => ({ job_id: 'job-2' }))
    ;(button(editor!.tree, '내보내기…').props.onClick as () => void)()
    await editor!.flush()
    const starting = (lyricsProps(editor!.tree).onMake as () => Promise<void>)()
    await editor!.flush()
    expect(getSong).toHaveBeenCalledTimes(2)
    const source = FakeEventSource.instances.find((item) => item.url.includes('/jobs/job-2/events'))
    if (!source) throw new Error('시작한 작업의 이벤트 연결이 없습니다.')
    source.emit('status', snapshot({ id: 'job-2', status: 'done' }))
    await sync()
    expect(getSongValue(parent!.tree).status.alignment).toBe('ready')
    beforeCompletion.resolve(running('job-2'))
    await starting
    await sync()
    expect(getSongValue(parent!.tree).status.alignment).toBe('ready')
    expect(getSongValue(parent!.tree).job).toBeNull()
  })

  it('진행 중인 곡의 조회 타이머는 컴포넌트가 사라지면 중단된다', async () => {
    const getSong = vi.fn().mockResolvedValue(running('job-1'))
    await mount(getSong)
    editor!.unmount(); parent!.unmount()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(getSong).toHaveBeenCalledTimes(1)
  })

  it('다른 화면을 보느라 곡 상세가 숨겨져 있어도 진행 중인 곡을 다시 조회한다', async () => {
    const getSong = vi.fn().mockResolvedValueOnce(running('job-1')).mockResolvedValue(ready('job-1'))
    await mount(getSong, undefined, false)
    await vi.advanceTimersByTimeAsync(5_000)
    await sync()
    expect(getSongValue(parent!.tree).status.alignment).toBe('ready')
    expect(getSong).toHaveBeenCalledTimes(3)
  })

  it.each(['done', 'failed', 'cancelled'] as const)('SSE가 running에 멈춰도 서버가 %s을 보고하면 그 상태를 표시하고 입력을 연다', async (status) => {
    const result = { ...initial, last_job: snapshot({ status }) }
    const getSong = vi.fn().mockResolvedValueOnce(running('job-1')).mockResolvedValue(result)
    await mount(getSong)
    FakeEventSource.instances[0].emit('status', snapshot({ status: 'running' }))
    await editor!.flush()
    ;(button(editor!.tree, '내보내기…').props.onClick as () => void)()
    await editor!.flush()
    expect(lyricsProps(editor!.tree).busy).toBe(true)
    await vi.advanceTimersByTimeAsync(5_000)
    await sync()
    const progress = findElement(editor!.tree, (element) => 'state' in element.props && 'fallback' in element.props)
    expect((progress?.props.state as JobEventsState).snapshot?.status).toBe(status)
    expect(lyricsProps(editor!.tree).busy).toBe(false)
    expect(button(editor!.tree, '만들기 설정').props.disabled).toBe(false)
  })

  it('서버에 진행 중 작업이 없으면 SSE의 이전 running만으로 입력을 막지 않는다', async () => {
    const getSong = vi.fn().mockResolvedValueOnce(running('job-1')).mockResolvedValue({ ...initial, last_job: snapshot({ status: 'running' }) })
    await mount(getSong)
    FakeEventSource.instances[0].emit('status', snapshot({ status: 'running' }))
    ;(button(editor!.tree, '내보내기…').props.onClick as () => void)()
    await editor!.flush()
    await vi.advanceTimersByTimeAsync(5_000)
    await sync()
    expect(lyricsProps(editor!.tree).busy).toBe(false)
  })

  it('다른 작업의 마지막 종료 상태로 현재 작업의 진행 상태를 덮지 않는다', async () => {
    const getSong = vi.fn().mockResolvedValue({ ...running('job-1'), last_job: snapshot({ id: 'job-2', status: 'done' }) })
    await mount(getSong)
    FakeEventSource.instances[0].emit('status', snapshot({ status: 'running' }))
    await editor!.flush()
    ;(button(editor!.tree, '내보내기…').props.onClick as () => void)()
    await editor!.flush()
    const progress = findElement(editor!.tree, (element) => 'state' in element.props && 'fallback' in element.props)
    expect((progress?.props.state as JobEventsState).snapshot?.id).toBe('job-1')
    expect((progress?.props.state as JobEventsState).snapshot?.status).toBe('running')
    expect(lyricsProps(editor!.tree).busy).toBe(true)
  })

  it('주기 조회가 끝날 때까지 중복 요청을 하지 않고 진행 중이면 다시 조회한다', async () => {
    const slow = deferred<Song>()
    const getSong = vi.fn().mockResolvedValueOnce(running('job-1')).mockImplementationOnce(() => slow.promise).mockResolvedValue(running('job-1'))
    await mount(getSong)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(getSong).toHaveBeenCalledTimes(2)
    slow.resolve(running('job-1'))
    await sync()
    await vi.advanceTimersByTimeAsync(5_000)
    await sync()
    expect(getSong).toHaveBeenCalledTimes(3)
  })

  it('SSE 알림이 없으면 진행 중 곡을 5초마다 조회하고 작업 종료와 언마운트에서 중단한다', async () => {
    const getSong = vi.fn().mockResolvedValueOnce(running('job-1')).mockResolvedValue(ready('job-1'))
    await mount(getSong)
    await vi.advanceTimersByTimeAsync(4_999)
    expect(getSong).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await sync()
    expect(getSong).toHaveBeenCalledTimes(3)
    expect(getSongValue(parent!.tree).status.alignment).toBe('ready')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(getSong).toHaveBeenCalledTimes(3)
    editor!.unmount(); parent!.unmount()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(getSong).toHaveBeenCalledTimes(3)
  })

  it('먼저 시작한 곡 조회가 더 늦게 끝나도 최신 응답을 덮어쓰지 않는다', async () => {
    const first = deferred<Song>()
    const second = deferred<Song>()
    const getSong = vi.fn().mockResolvedValueOnce(initial).mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise)
    await mount(getSong)
    ;(button(editor!.tree, '내보내기…').props.onClick as () => void)()
    await editor!.flush()
    const onChanged = lyricsProps(editor!.tree).onChanged as () => void
    onChanged(); onChanged()
    second.resolve({ ...ready('job-1'), last_job: null })
    await sync()
    first.resolve(running('job-1'))
    await sync()
    expect(getSongValue(parent!.tree).status.alignment).toBe('ready')
    expect(getSongValue(parent!.tree).job).toBeNull()
  })
})
