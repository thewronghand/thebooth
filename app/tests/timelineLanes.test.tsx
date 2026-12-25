import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { ApiError, type Api, type Waveform, type WaveformKind } from '@/lib/api'
import { noPitch } from './fixtures/pitch'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
import { LaneHeads, type LaneMutes } from '@/features/editor/LaneHeads'
import { Timeline, TimelinePlaceholder } from '@/features/editor/Timeline'

const shape = (level: number): Waveform => ({ duration: 10, points: 2, values: [[-level, level], [0, 0]] })
const waves: Record<WaveformKind, Waveform> = { vocals: shape(1), mr: shape(0.5), original: shape(0.25) }
const FAILED = '추출 음원이 없습니다.'
const getWaveform = vi.fn<Api['getWaveform']>()
const api = { getNotes: vi.fn().mockResolvedValue({ notes: [] }), getWaveformRange: vi.fn().mockResolvedValue(shape(0)), getWaveform } as unknown as Api
const onToggle = vi.fn()
let mutes: LaneMutes
let vocals: Waveform
let harness: HookHarness | undefined

async function mount(): Promise<void> {
  harness = new HookHarness(() => Timeline({ api, songId: 'one', waveform: vocals, mutes, blocks: [], selected: null, selectionVersion: 0, editable: true, busy: false, emptyState: 'empty', resetIndices: new Set(), drafts: {}, compact: 'normal', fill: false, pitch: noPitch, problems: [], position: 0, playing: false, snap: false, stopped: true, onSnapChange: () => {}, onSelect: () => {}, onChange: () => {}, onSeek: () => {}, onAddLyrics: () => {}, onShowLyrics: () => {} }))
  await harness.flush()
}
const lane = (name: WaveformKind) => findElement(harness!.tree, (item) => item.props['data-lane'] === name)!
const drawn = (name: WaveformKind) => findElement(lane(name), (item) => 'wave' in item.props)!.props.wave
const heads = (tree: ReactNode) => { const found = findElement(tree, (item) => item.type === LaneHeads)!; return LaneHeads(found.props as unknown as LaneMutes) }
const mute = (tree: ReactNode, label: string) => findElement(heads(tree), (item) => item.props.label === label) as ReactElement<{ icon: string; pressed: boolean; disabled: boolean; reason: string | null; onClick: () => void }>

beforeEach(() => {
  vocals = waves.vocals; onToggle.mockReset()
  mutes = { muted: { vocals: false, mr: true, original: true }, reason: null, onToggle }
  getWaveform.mockReset().mockImplementation(async (_id, _points, kind = 'vocals') => waves[kind])
  vi.stubGlobal('window', { setTimeout, clearTimeout, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

describe('곡 전체 파형의 보컬·MR·원곡 줄', () => {
  it('줄마다 자기 파형을 그리고 음소거한 줄만 흐리게 표시한다', async () => {
    await mount()
    expect([drawn('vocals'), drawn('mr'), drawn('original')]).toEqual([waves.vocals, waves.mr, waves.original])
    expect(['vocals', 'mr', 'original'].map((name) => lane(name as WaveformKind).props['data-muted'])).toEqual([undefined, true, true])
  })
  it('음소거 버튼은 자기 줄만 바꾼다', async () => {
    await mount()
    expect(mute(harness!.tree, '보컬 음소거').props).toMatchObject({ icon: 'sound', pressed: false, disabled: false })
    expect(mute(harness!.tree, 'MR 음소거').props).toMatchObject({ icon: 'muted', pressed: true, disabled: false })
    expect(mute(harness!.tree, '원곡 음소거').props).toMatchObject({ icon: 'muted', pressed: true, disabled: false })
    mute(harness!.tree, '보컬 음소거').props.onClick(); mute(harness!.tree, 'MR 음소거').props.onClick()
    expect(onToggle.mock.calls).toEqual([['vocals'], ['mr']])
  })
  it('한 줄의 파형을 못 받아도 나머지 줄은 그리고 이유를 도구줄에 알린다', async () => {
    getWaveform.mockImplementation(async (_id, _points, kind = 'vocals') => { if (kind === 'original') throw new ApiError(400, FAILED); return waves[kind] })
    await mount()
    expect(drawn('mr')).toBe(waves.mr); expect(drawn('original')).toBeNull()
    expect(findElement(harness!.tree, (item) => item.props.role === 'status' && item.props.children === `원곡 파형: ${FAILED}`)).toBeDefined()
  })
  it('두 줄을 모두 못 받으면 어느 줄인지 둘 다 알린다', async () => {
    getWaveform.mockRejectedValue(new Error('끊김'))
    await mount()
    expect(findElement(harness!.tree, (item) => item.props.role === 'status' && item.props.children === 'MR 파형: 불러오지 못했습니다. 원곡 파형: 불러오지 못했습니다.')).toBeDefined()
  })
  it('다시 만들어 보컬 파형이 바뀌면 MR·원곡 파형도 다시 받는다', async () => {
    await mount()
    expect(getWaveform).toHaveBeenCalledTimes(2)
    harness!.rerender(); await harness!.flush()
    expect(getWaveform).toHaveBeenCalledTimes(2)
    vocals = shape(0.9); harness!.rerender(); await harness!.flush()
    expect(getWaveform.mock.calls.map((call) => call[2])).toEqual(['mr', 'original', 'mr', 'original'])
  })
  it('파형이 없어도 세 줄 자리와 버튼을 믹서 상태대로 보인다', () => {
    const placeholder = (reason: string | null) => TimelinePlaceholder({ wave: 'error', mutes: { ...mutes, reason }, fill: false, compact: 'normal' })
    const waiting = '믹서가 준비되면 쓸 수 있습니다.'
    for (const label of ['보컬 음소거', 'MR 음소거', '원곡 음소거']) expect(mute(placeholder(waiting), label).props).toMatchObject({ disabled: true, reason: waiting })
    mute(placeholder(null), '원곡 음소거').props.onClick()
    expect(onToggle.mock.calls).toEqual([['original']])
  })
})
