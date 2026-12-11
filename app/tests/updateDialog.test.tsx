import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateState } from '@shared/ipc'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { UpdateDialog } from '@/features/update/UpdateDialog'

const listeners = new Set<(state: UpdateState) => void>()
const bridge = {
  getUpdate: vi.fn(async (): Promise<UpdateState> => ({ status: 'idle' })),
  onUpdate: (callback: (state: UpdateState) => void) => { listeners.add(callback); return () => { listeners.delete(callback) } },
  checkUpdate: vi.fn(async () => {}), downloadUpdate: vi.fn(async () => {}), installUpdate: vi.fn(async () => {}), dismissUpdate: vi.fn(async () => {})
}
let harness: HookHarness
const modal = (): Element => findElement(harness.tree, (item) => item.type === Modal)!
function button(label: string): Element | undefined {
  return findElement(modal().props.footer as ReactNode, (item) => item.props.children === label && typeof item.props.onClick === 'function')
}
async function show(state: UpdateState): Promise<void> {
  for (const listener of listeners) listener(state)
  await harness.flush()
}
beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubGlobal('window', { thebooth: bridge })
  harness = new HookHarness(() => UpdateDialog())
  await harness.flush()
})
afterEach(() => { harness.unmount(); vi.unstubAllGlobals(); expect(listeners.size).toBe(0) })

describe('업데이트 창', () => {
  it('알릴 것이 없거나 설치를 위해 끝내는 중이면 닫혀 있다', async () => {
    expect(modal().props.isOpen).toBe(false)
    await show({ status: 'ready', version: '0.4.0' })
    expect(modal().props.isOpen).toBe(true)
    await show({ status: 'installing', version: '0.4.0' })
    expect(modal().props.isOpen).toBe(false)
  })
  it.each([
    [{ status: 'available', version: '0.4.0', current: '0.3.0' }, '업데이트', 'downloadUpdate'],
    [{ status: 'ready', version: '0.4.0' }, '다시 시작', 'installUpdate'],
    [{ status: 'failed', message: '실패', retry: 'check' }, '다시 시도', 'checkUpdate'],
    [{ status: 'failed', message: '실패', retry: 'download' }, '다시 시도', 'downloadUpdate'],
    [{ status: 'available', version: '0.4.0', current: '0.3.0' }, '나중에', 'dismissUpdate'],
    [{ status: 'downloading', version: '0.4.0', progress: 0.5 }, '취소', 'dismissUpdate']
  ] as const)('%o에서 %s를 누르면 %s를 부른다', async (state, label, method) => {
    await show(state)
    ;(button(label)!.props.onClick as () => void)()
    expect(bridge[method]).toHaveBeenCalledOnce()
  })
  it('받는 중에는 취소 버튼으로만 닫는다', async () => {
    await show({ status: 'downloading', version: '0.4.0', progress: 0.5 })
    expect(modal().props.dismissible).toBe(false)
    expect(button('취소')).toBeDefined()
  })
  it('설치 준비 중에는 닫을 수 없다', async () => {
    await show({ status: 'preparing', version: '0.4.0' })
    expect(modal().props.dismissible).toBe(false)
    expect(modal().props.footer).toBeUndefined()
  })
})
