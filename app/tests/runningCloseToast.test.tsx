import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HookHarness } from './hookHarness'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))

interface ShownAction { label: string; ariaLabel?: string; onClick: () => void }
const toast = vi.hoisted(() => ({ active: false, actions: [] as ShownAction[], dismissed: 0 }))
vi.mock('@thewrong/ui', () => ({
  showActionToast: ({ actions }: { actions: ShownAction[] }) => { toast.active = true; toast.actions = actions; return 'action-toast' },
  dismissActionToast: () => { toast.active = false; toast.dismissed += 1 },
  isActionToastActive: () => toast.active
}))

import { useRunningCloseToast, warnCloseWhileRunning } from '@/components/runningCloseToast'

let harness: HookHarness | undefined
let active = true
let warn: ReturnType<typeof useRunningCloseToast> | undefined

function mount(): HookHarness {
  harness = new HookHarness(() => { warn = useRunningCloseToast(active); return null })
  return harness
}

beforeEach(() => { toast.active = false; toast.actions = []; toast.dismissed = 0; active = true })
afterEach(() => { harness?.unmount(); harness = undefined })

describe('작업 중 닫기 경고 토스트', () => {
  it('계속 보기를 맨 앞에 두어 열리자마자 Enter를 눌러도 닫히지 않고, 버리기는 작업을 취소하고 닫는다', () => {
    const onClose = vi.fn(); const onCancelJob = vi.fn()
    warnCloseWhileRunning({ label: '만들기', onClose, onCancelJob })
    expect(toast.actions.map((item) => item.label)).toEqual(['계속 보기', '닫기', '버리기'])
    expect(toast.actions[2].ariaLabel).toBe('버리기(만들기 취소하고 닫기)')
    toast.actions[0].onClick()
    expect(onCancelJob).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled()
    toast.actions.find((item) => item.label === '버리기')?.onClick()
    expect(onCancelJob).toHaveBeenCalledOnce(); expect(onClose).toHaveBeenCalledOnce()
    warnCloseWhileRunning({ label: '가사 저장하기', onClose: vi.fn() })
    expect(toast.actions.map((item) => item.label)).toEqual(['계속 보기', '닫기'])
  })

  it('작업이 끝나면 떠 있던 경고를 닫아 끝난 작업의 취소를 부르지 않게 한다', async () => {
    const view = mount()
    await view.flush()
    const onCancelJob = vi.fn()
    warn?.({ label: '만들기', onClose: vi.fn(), onCancelJob })
    expect(toast.active).toBe(true)
    active = false
    view.rerender()
    await view.flush()
    expect(toast.active).toBe(false)
    expect(toast.dismissed).toBe(1)
    expect(onCancelJob).not.toHaveBeenCalled()
  })

  it('화면이 사라지면 그 화면이 띄운 경고를 닫는다', async () => {
    const view = mount()
    await view.flush()
    warn?.({ label: '내보내기', onClose: vi.fn() })
    view.unmount(); harness = undefined
    expect(toast.active).toBe(false)
  })

  it('버튼으로 이미 닫았거나 다른 곳이 띄운 경고는 건드리지 않는다', async () => {
    const view = mount()
    await view.flush()
    const onClose = vi.fn()
    warn?.({ label: '만들기', onClose })
    toast.actions.find((item) => item.label === '닫기')?.onClick()
    expect(onClose).toHaveBeenCalledOnce()
    toast.active = false
    warnCloseWhileRunning({ label: '가사 저장하기', onClose: vi.fn() })
    active = false
    view.rerender()
    await view.flush()
    expect(toast.active).toBe(true)
    expect(toast.dismissed).toBe(0)
  })
})
