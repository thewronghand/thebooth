import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '@/lib/api'
import { defaultMutes } from './fixtures/lanes'
import { noPitch } from './fixtures/pitch'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
import { Timeline } from '@/features/editor/Timeline'

const waveform = { duration: 100, points: 2, values: [[0, 0], [0, 0]] as [number, number][] }
const api = { getNotes: vi.fn().mockResolvedValue({ notes: [] }), getWaveformRange: vi.fn().mockResolvedValue(waveform), getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }) } as unknown as Api
let harness: HookHarness | undefined
let position = 0
let playing = false
let reveal = 0
let detailHeight: number | undefined
let fill = false

function labelled(label: string): Element {
  const found = findElement(harness!.tree, (item) => item.props['aria-label'] === label)
  if (!found) throw new Error('요소가 없습니다.')
  return found
}
const detailBox = () => findElement(harness!.tree, (item) => 'data-detail-size' in item.props)!
const viewLeft = () => parseFloat((labelled('보는 구간').props.style as { left: string }).left)
async function mount(): Promise<void> {
  harness = new HookHarness(() => Timeline({ api, songId: 'test', waveform, mutes: defaultMutes, blocks: [], selected: null, selectionVersion: 0, editable: true, busy: false, emptyState: 'empty', resetIndices: new Set(), drafts: {}, compact: 'normal', fill, pitch: noPitch, problems: [], position, playing, detailHeight, reveal, snap: false, stopped: true, onSnapChange: () => {}, onSelect: () => {}, onChange: () => {}, onSeek: () => {}, onAddLyrics: () => {}, onShowLyrics: () => {} }))
  await harness.flush()
}
async function update(): Promise<void> { harness!.rerender(); await harness!.flush(); await vi.advanceTimersByTimeAsync(20); await harness!.flush() }

beforeEach(() => {
  vi.useFakeTimers(); position = 0; playing = false; reveal = 0; detailHeight = undefined; fill = false
  vi.stubGlobal('window', { setTimeout, clearTimeout, requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(() => fn(0), 16), cancelAnimationFrame: clearTimeout, addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })

describe('탐색 바로 옮긴 위치 따라가기', () => {
  it('멈춘 상태에서 위치만 바뀌면 보는 구간을 그대로 둔다', async () => {
    await mount()
    position = 50; await update()
    expect(viewLeft()).toBe(0)
  })
  it('탐색 바로 보는 구간 밖으로 옮기면 재생 중 따라가기와 같은 규칙으로 옮긴다', async () => {
    await mount()
    position = 50; reveal = 1; await update()
    expect(viewLeft()).toBeCloseTo(48)
    position = 55; reveal = 2; await update()
    expect(viewLeft()).toBeCloseTo(48)
    position = 5; reveal = 3; await update()
    expect(viewLeft()).toBeCloseTo(3)
  })
  it('상세 트랙 높이를 받으면 그 높이로 그리고 채우기 모드에서는 무시한다', async () => {
    detailHeight = 300; await mount()
    expect(detailBox().props.style).toEqual({ height: 300 })
    expect(detailBox().props.className).not.toContain('clamp')
    harness!.unmount(); detailHeight = undefined; await mount()
    expect(detailBox().props.style).toBeUndefined()
    expect(detailBox().props.className).toContain('h-[clamp(112px,calc(var(--view-height)*0.2),220px)]')
    harness!.unmount(); detailHeight = 300; fill = true; await mount()
    expect(detailBox().props.style).toBeUndefined()
  })
})

it('재생 중 위치가 보는 구간 밖으로 나가면 따라가고, 곡 길이를 넘은 위치에서는 끝 구간에 머문다', async () => {
  await mount()
  playing = true
  position = 50; await update()
  expect(viewLeft()).toBeCloseTo(48)
  position = 60; await update()
  expect(viewLeft()).toBeCloseTo(48)
  position = 101; await update()
  expect(viewLeft()).toBeCloseTo(80)
  position = 102; await update()
  expect(viewLeft()).toBeCloseTo(80)
})
