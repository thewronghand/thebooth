import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateState } from '@shared/ipc'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { UpdateDialog } from '@/features/update/UpdateDialog'
import { parseChanges, ReleaseNotesList } from '@/features/update/ReleaseNotesList'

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
    expect(modal().props.open).toBe(false)
    await show({ status: 'ready', version: '0.4.0' })
    expect(modal().props.open).toBe(true)
    await show({ status: 'installing', version: '0.4.0' })
    expect(modal().props.open).toBe(false)
  })
  it.each<[UpdateState, string, 'checkUpdate' | 'downloadUpdate' | 'installUpdate' | 'dismissUpdate']>([
    [{ status: 'available', version: '0.4.0', current: '0.3.0', notes: [] }, '업데이트', 'downloadUpdate'],
    [{ status: 'ready', version: '0.4.0' }, '다시 시작', 'installUpdate'],
    [{ status: 'failed', message: '실패', retry: 'check' }, '다시 시도', 'checkUpdate'],
    [{ status: 'failed', message: '실패', retry: 'download' }, '다시 시도', 'downloadUpdate'],
    [{ status: 'available', version: '0.4.0', current: '0.3.0', notes: [] }, '나중에', 'dismissUpdate'],
    [{ status: 'downloading', version: '0.4.0', progress: 0.5 }, '취소', 'dismissUpdate']
  ])('%o에서 %s를 누르면 %s를 부른다', async (state, label, method) => {
    await show(state)
    ;(button(label)!.props.onClick as () => void)()
    expect(bridge[method]).toHaveBeenCalledOnce()
  })
  it.each([
    { status: 'available', version: '0.4.0', current: '0.3.0', notes: [{ version: '0.4.0', changes: '- 새 기능' }] },
    { status: 'latest', version: '0.4.0', notes: [{ version: '0.4.0', changes: '- 새 기능' }] }
  ] as const)('$status 창에 바뀐 점을 보여 준다', async (state) => {
    await show(state as unknown as UpdateState)
    expect(findElement(modal().props.children as ReactNode, (item) => item.type === ReleaseNotesList)?.props.notes).toEqual(state.notes)
  })
  it('최신 버전 창은 버전을 한 번만 보여 준다', async () => {
    const version = () => findElement(modal().props.children as ReactNode, (item) => item.props.id !== undefined && item.props.id === modal().props.describedBy)
    await show({ status: 'latest', version: '0.4.0', notes: [] })
    expect(version()).toBeDefined()
    await show({ status: 'latest', version: '0.4.0', notes: [{ version: '0.4.0', changes: '- 새 기능' }] })
    expect(modal().props.describedBy).toBeUndefined()
    expect(version()).toBeUndefined()
  })
  it('릴리스에 쓰는 제목·목록·문단을 나눈다', () => {
    expect(parseChanges('### 편집기\n- 하나\n- **둘**: 설명\n\n**고친 것**\n\n안내 문장\n- 셋')).toEqual([
      { kind: 'heading', text: '편집기' }, { kind: 'list', items: ['하나', '**둘**: 설명'] },
      { kind: 'heading', text: '고친 것' }, { kind: 'paragraph', text: '안내 문장' }, { kind: 'list', items: ['셋'] }
    ])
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
