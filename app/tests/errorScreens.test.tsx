import type { ReactElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { CrashBoundary, CrashScreen } from '@/features/errors/CrashScreen'
import { ErrorSharingQuestion, SHARING_QUESTION } from '@/features/errors/ErrorSharingQuestion'
import { ErrorSharingSetting } from '@/features/errors/ErrorSharingSetting'
import { captureErrors } from '@/lib/errorCapture'
import type { ErrorSharing } from '@shared/errorReport'
import { reportFailure, sendFailuresTo } from '@shared/reportFailure'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const { showOwnedToast } = vi.hoisted(() => ({ showOwnedToast: vi.fn() }))
vi.mock('@/components/ownedToast', () => ({ showOwnedToast }))

let push: (state: ErrorSharing) => void = () => {}
const bridge = {
  reportError: vi.fn(async () => {}), copyErrorInfo: vi.fn(async () => {}), reloadWindow: vi.fn(async () => {}),
  getErrorSharing: vi.fn(async (): Promise<ErrorSharing> => ({ available: true, consent: null, asking: false })),
  setErrorSharing: vi.fn(async () => ({ available: true, consent: 'on', asking: false })),
  onErrorSharing: vi.fn((callback: (state: ErrorSharing) => void) => { push = callback; return () => {} })
}
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal('window', { thebooth: bridge }) })

it('오류가 난 뒤에만 한 번 묻고, 고른 답을 저장한다', async () => {
  const view = new HookHarness(() => ErrorSharingQuestion())
  await view.flush()
  expect(showOwnedToast).not.toHaveBeenCalled()
  push({ available: true, consent: null, asking: true }); await view.flush()
  push({ available: true, consent: null, asking: true }); await view.flush()
  expect(showOwnedToast).toHaveBeenCalledOnce()
  const { message, actions } = showOwnedToast.mock.calls[0][0] as { message: string; actions: { label: string; onClick: () => void }[] }
  expect(message).toBe(SHARING_QUESTION)
  actions.find((action) => action.label === '보내기')!.onClick(); expect(bridge.setErrorSharing).toHaveBeenLastCalledWith(true)
  actions.find((action) => action.label === '보내지 않기')!.onClick(); expect(bridge.setErrorSharing).toHaveBeenLastCalledWith(false)
})

it('보낼 수 없는 빌드에서는 설정을 숨기고, 보낼 수 있으면 지금 답을 보인다', async () => {
  const view = new HookHarness(() => ErrorSharingSetting())
  await view.flush()
  const checked = () => findElement(view.tree, (item) => 'onCheckedChange' in item.props)!.props.checked
  expect(checked()).toBe(false)
  push({ available: true, consent: 'on', asking: false }); await view.flush()
  expect(checked()).toBe(true)
  push({ available: false, consent: null, asking: false }); await view.flush()
  expect(view.tree).toBeNull()
})

it('화면을 그리다 오류가 나면 빈 화면 대신 다시 열기와 오류 정보 복사를 보인다', async () => {
  const boundary = new CrashBoundary({ children: '정상' })
  expect(boundary.render()).toBe('정상')
  boundary.state = CrashBoundary.getDerivedStateFromError()
  expect((boundary.render() as ReactElement).type).toBe(CrashScreen)
  const view = new HookHarness(() => CrashScreen())
  await view.flush()
  const press = (label: string) => findElement(view.tree, (item) => item.props.children === label)!.props.onClick as () => void
  press('다시 열기')(); expect(bridge.reloadWindow).toHaveBeenCalledOnce()
  press('오류 정보 복사')(); await view.flush()
  expect(bridge.copyErrorInfo).toHaveBeenCalledOnce()
  expect(findElement(view.tree, (item) => item.props.children === '오류 정보를 복사했습니다')).toBeDefined()
})

it('잡히지 않은 오류는 오류로, 처리한 실패는 경고로 알린다', () => {
  vi.stubGlobal('ErrorEvent', class extends Event { constructor(type: string, readonly error: unknown) { super(type) } })
  vi.stubGlobal('PromiseRejectionEvent', class extends Event { constructor(type: string, readonly reason: unknown) { super(type) } })
  const silent = vi.spyOn(console, 'error').mockImplementation(() => {})
  const target = new EventTarget()
  try {
    captureErrors(target)
    target.dispatchEvent(new ErrorEvent('error', new TypeError('비밀') as never))
    target.dispatchEvent(new ErrorEvent('error', undefined))
    target.dispatchEvent(new PromiseRejectionEvent('unhandledrejection', new RangeError('비밀') as never))
    target.dispatchEvent(new PromiseRejectionEvent('unhandledrejection', new DOMException('취소', 'AbortError') as never))
    reportFailure('[start] 폴더 설정 읽기 실패', new Error('비밀'))
  } finally { sendFailuresTo(null); silent.mockRestore() }
  expect(bridge.reportError.mock.calls.map((call: unknown[]) => call[0])).toEqual([
    expect.objectContaining({ level: 'error', kind: 'TypeError' }), expect.objectContaining({ level: 'error', kind: 'RangeError' }),
    expect.objectContaining({ level: 'warning', kind: 'Error', note: '[start] 폴더 설정 읽기 실패' })
  ])
  expect(JSON.stringify(bridge.reportError.mock.calls)).not.toContain('비밀')
})
