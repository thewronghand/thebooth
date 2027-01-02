import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initialExport, exportRequest } from '@/features/songs/songLogic'
import { ExportScreenPanel } from '@/features/songs/ExportScreenPanel'
import { InfoTip } from '@/components/InfoTip'
import { estimateLabel, useExportEstimate } from '@/features/songs/useExportEstimate'
import type { Api, ExportRequest, ExportSettings } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'
import { songOf } from './fixtures'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))

const request = (patch: Partial<ExportSettings> = {}): ExportRequest => exportRequest({ ...initialExport(null), output_dir: '/tmp', ...patch }, 'smooth', 'landscape')
let harness: HookHarness | undefined
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { harness?.unmount(); harness = undefined; vi.useRealTimers() })

describe('내보내기 예상 시간', () => {
  it.each([[0.4, '약 5초'], [38, '약 40초'], [60, '약 1분'], [84, '약 1분 30초'], [600, '약 10분'], [601, '약 11분']])('%s초는 「%s」로 적는다', (seconds, label) => {
    expect(estimateLabel(seconds)).toBe(label)
  })

  function start(estimateExport: Api['estimateExport']) {
    const state: { body: ExportRequest | null; shown: string | null } = { body: request(), shown: null }
    const api = { estimateExport } as Api
    harness = new HookHarness(() => { state.shown = useExportEstimate(api, 'song', state.body, null); return null })
    const wait = async () => { await vi.advanceTimersByTimeAsync(200); await harness!.flush() }
    const change = async (body: ExportRequest | null) => { state.body = body; harness!.rerender(); await harness!.flush() }
    return { state, wait, change }
  }

  it('연달아 바꾸면 마지막 설정만 묻고, 늦게 온 옛 답은 버린다', async () => {
    const answers: ((seconds: number) => void)[] = []
    const ask = vi.fn<Api['estimateExport']>(() => new Promise((resolve) => { answers.push((seconds) => resolve({ seconds })) }))
    const { state, wait, change } = start(ask)
    await harness!.flush(); await wait()
    await change(request({ tracks: ['vocals'] })); await change(request({ tracks: ['mr', 'vocals'] })); await wait()
    expect(ask.mock.calls.map(([, body]) => body.tracks)).toEqual([['mr'], ['mr', 'vocals']])
    expect(ask.mock.calls[0][2]?.aborted).toBe(true)
    expect(state.shown).toBeNull()
    answers[1](40); await wait()
    expect(state.shown).toBe('약 40초')
    answers[0](10); await wait()
    expect(state.shown).toBe('약 40초')
    harness!.rerender(); await harness!.flush(); await wait()
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('설정을 바꾸면 새 답이 올 때까지 옛 값을 보이지 않는다', async () => {
    const seconds = [40, 90]
    const { state, wait, change } = start(vi.fn<Api['estimateExport']>(async () => ({ seconds: seconds.shift()! })))
    await harness!.flush(); await wait()
    expect(state.shown).toBe('약 40초')
    await change(request({ tracks: ['vocals'] }))
    expect(state.shown).toBeNull()
    await wait()
    expect(state.shown).toBe('약 1분 30초')
  })

  it('내보낼 수 없거나 어림하지 못하면 비운다', async () => {
    const ask = vi.fn<Api['estimateExport']>(async () => ({ seconds: 40 }))
    const { state, wait, change } = start(ask)
    await harness!.flush(); await wait()
    expect(state.shown).toBe('약 40초')
    await change(null); await wait()
    expect(state.shown).toBeNull(); expect(ask).toHaveBeenCalledOnce()
    ask.mockRejectedValue(new Error('실패'))
    await change(request({ tracks: ['vocals'] })); await wait()
    expect(state.shown).toBeNull()
  })
})

it('화면의 ⓘ에는 해상도와 테마를 뺀 설정이 불릿으로 들어간다', async () => {
  const form = { ...initialExport(null), formats: ['mp4'] as ExportSettings['formats'] }
  harness = new HookHarness(() => ExportScreenPanel({ song: songOf({}), form, orientation: 'landscape', preview: null }))
  await harness.flush()
  const list = findElement(harness.tree, (item) => item.type === InfoTip)!.props.description as Element
  expect(list.type).toBe('ul')
  expect((list.props.children as Element[]).map(({ type, key }) => [type, key])).toContainEqual(['li', '배경'])
})
