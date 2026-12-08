import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HookHarness } from './hookHarness'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))

interface ShownAction { label: string; variant?: string; onClick: () => void }
const toast = vi.hoisted(() => ({ active: false, message: '', tone: '', actions: [] as ShownAction[], dismissed: 0 }))
vi.mock('@thewrong/ui', () => ({
  showActionToast: ({ message, tone, actions }: { message: string; tone: string; actions: ShownAction[] }) => { toast.active = true; toast.message = message; toast.tone = tone; toast.actions = actions; return 'action-toast' },
  dismissActionToast: () => { toast.active = false; toast.dismissed += 1 },
  isActionToastActive: () => toast.active
}))

import { useConfirmToast } from '@/components/confirmToast'

let harness: HookHarness | undefined
let releaseKey: unknown = 'a'
let ask: ReturnType<typeof useConfirmToast> | undefined

async function mount(): Promise<HookHarness> {
  harness = new HookHarness(() => { ask = useConfirmToast(releaseKey); return null })
  await harness.flush()
  return harness
}

beforeEach(() => { toast.active = false; toast.actions = []; toast.dismissed = 0; releaseKey = 'a' })
afterEach(() => { harness?.unmount(); harness = undefined })

it('경고 토스트에 취소와 실행 버튼을 두고, 실행을 고를 때만 실행한다', async () => {
  await mount()
  const onConfirm = vi.fn()
  ask?.({ message: '되돌릴까요?', action: '초기화', onConfirm })
  expect(toast).toMatchObject({ active: true, message: '되돌릴까요?', tone: 'warning' })
  expect(toast.actions.map((item) => [item.label, item.variant])).toEqual([['취소', 'secondary'], ['초기화', 'danger']])
  toast.actions[0].onClick()
  expect(onConfirm).not.toHaveBeenCalled()
  toast.actions[1].onClick()
  expect(onConfirm).toHaveBeenCalledOnce()
})

it('기준 값이 바뀌거나 화면이 사라지면 떠 있던 확인을 닫는다', async () => {
  const view = await mount()
  const onConfirm = vi.fn()
  ask?.({ message: '되돌릴까요?', action: '초기화', onConfirm })
  view.rerender(); await view.flush()
  expect(toast.active).toBe(true)
  releaseKey = 'b'; view.rerender(); await view.flush()
  expect(toast).toMatchObject({ active: false, dismissed: 1 })
  ask?.({ message: '되돌릴까요?', action: '초기화', onConfirm })
  view.unmount(); harness = undefined
  expect(toast).toMatchObject({ active: false, dismissed: 2 })
  expect(onConfirm).not.toHaveBeenCalled()
})

it('이미 고른 확인이나 다른 곳이 띄운 토스트는 닫지 않는다', async () => {
  const view = await mount()
  ask?.({ message: '되돌릴까요?', action: '초기화', onConfirm: vi.fn() })
  toast.actions[1].onClick()
  toast.active = true
  releaseKey = 'b'; view.rerender(); await view.flush()
  expect(toast.dismissed).toBe(0)
})
