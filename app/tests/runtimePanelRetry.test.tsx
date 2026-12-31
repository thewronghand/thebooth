import { Button, Collapsible, Select } from '@thewrong/ui'
import type { ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeState } from '@shared/ipc'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { RuntimePanel } from '@/features/prepare/RuntimePanel'
import { IconAction } from '@/features/songs/IconAction'

const bridge = {
  platform: 'win32' as string,
  retryRuntime: vi.fn(async () => {}),
  cancelRuntime: vi.fn(async () => {})
}
let harness: HookHarness | undefined
beforeEach(() => {
  bridge.platform = 'win32'
  bridge.retryRuntime.mockReset().mockResolvedValue(undefined)
  bridge.cancelRuntime.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal('window', { thebooth: bridge })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

async function mount(state: RuntimeState): Promise<void> {
  harness = new HookHarness(() => RuntimePanel({ state })); await harness.flush()
}
const select = () => findElement(harness!.tree, (item) => item.type === Select)
const button = (label: string) => findElement(harness!.tree, (item) => item.type === IconAction && item.props.label === label)
async function pick(value: string): Promise<void> { ;(select()!.props.onValueChange as (value: string) => void)(value); await harness!.flush() }
async function press(label: string): Promise<void> { ;(button(label)!.props.onClick as () => void)(); await harness!.flush() }

it('실행 기록은 접어 두었다가 [자세히]로 펼치고, 펼침 상태를 알린다', async () => {
  await mount({ status: 'failed', message: '실패', logs: ['첫 줄', '둘째 줄'] })
  const logs = findElement(harness!.tree, (item) => Array.isArray(item.props.logs))!
  const section = new HookHarness(() => (logs.type as (props: Record<string, unknown>) => ReactNode)(logs.props))
  try {
    await section.flush()
    const toggle = () => findElement(section.tree, (item) => item.type === Button && item.props.children === '자세히')!
    for (const open of [false, true, false]) {
      expect(toggle().props['aria-expanded']).toBe(open)
      const details = findElement(section.tree, (item) => item.type === Collapsible)!
      expect(details.props).toMatchObject({ open, unmountWhenClosed: true })
      const markup = renderToStaticMarkup(details as unknown as ReactElement)
      if (open) expect(markup).toContain('첫 줄\n둘째 줄'); else expect(markup).toBe('')
      ;(toggle().props.onClick as () => void)(); await section.flush()
    }
  } finally { section.unmount() }
})

describe('실행 환경 구성 실패·취소 뒤 다시 고르기', () => {
  it.each(['cu126', 'cu132'] as const)('실패하면 실행 환경을 다른 것으로 골라 다시 시도할 수 있다(%s)', async (variant) => {
    await mount({ status: 'failed', message: 'CUDA 패키지를 받지 못했습니다.', logs: [], variant })
    expect(select()?.props.value).toBe('gpu')
    expect(select()?.props.options).toEqual([{ value: 'gpu', label: 'NVIDIA GPU' }, { value: 'cpu', label: 'CPU' }])
    await pick('cpu')
    await press('다시 시도')
    expect(bridge.retryRuntime).toHaveBeenCalledWith('cpu')
  })

  it('고르지 않고 다시 시도하면 실행 환경을 넘기지 않고, 안내는 중립 문구(지난 선택 그대로)다', async () => {
    await mount({ status: 'failed', message: '실패', logs: [] })
    expect(select()?.props.value).toBe('')
    expect(select()?.props.placeholder).toBe('지난 선택 그대로')
    const label = findElement(harness!.tree, (item) => item.type === 'label')
    expect(select()?.props.id).toBeTruthy()
    expect(label?.props.htmlFor).toBe(select()?.props.id)
    expect(label?.props.children).toBe('다시 시도할 실행 환경')
    await press('다시 시도')
    expect(bridge.retryRuntime).toHaveBeenCalledWith()
  })

  it('취소한 뒤에도 실행 환경을 바꿔 다시 시작할 수 있다', async () => {
    await mount({ status: 'cancelled', variant: 'cpu' })
    await pick('gpu')
    await press('다시 시작')
    expect(bridge.retryRuntime).toHaveBeenCalledWith('gpu')
  })

  it('선택지가 하나뿐(macOS)이거나 구성 중이면 고르는 칸이 없다', async () => {
    bridge.platform = 'darwin'
    await mount({ status: 'failed', message: '실패', logs: [], variant: 'default' })
    expect(select()).toBeUndefined()
    await press('다시 시도')
    expect(bridge.retryRuntime).toHaveBeenCalledWith()
    harness!.unmount()
    bridge.platform = 'win32'
    await mount({ status: 'syncing', stage: 'installing', startedAt: 1, variant: 'cu132', reason: 'initial', logs: [] })
    expect(select()).toBeUndefined()
  })
})
