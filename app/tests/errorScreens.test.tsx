import { Modal } from '@thewrong/ui'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CrashBoundary, CrashScreen } from '@/features/errors/CrashScreen'
import { ErrorSharingQuestion } from '@/features/errors/ErrorSharingQuestion'
import { ErrorSharingSetting } from '@/features/errors/ErrorSharingSetting'
import { captureErrors } from '@/lib/errorCapture'
import type { ErrorSharing } from '@shared/errorReport'
import { reportFailure, sendFailuresTo } from '@shared/reportFailure'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@thewrong/ui', async (original) => ({
  ...await original<typeof import('@thewrong/ui')>(),
  showActionToast: ({ message, actions }: Pick<typeof toast, 'message' | 'actions'>) => { Object.assign(toast, { active: true, message, actions }) },
  dismissActionToast: () => { toast.active = false },
  isActionToastActive: () => toast.active
}))

let push: (state: ErrorSharing) => void = () => {}
const bridge = {
  reportError: vi.fn(async () => {}), copyErrorInfo: vi.fn(async () => {}), reloadWindow: vi.fn(async () => {}),
  getErrorSharing: vi.fn(async (): Promise<ErrorSharing> => ({ available: true, consent: null, asking: false })),
  setErrorSharing: vi.fn(async () => ({ available: true, consent: 'on', asking: false })),
  onErrorSharing: vi.fn((callback: (state: ErrorSharing) => void) => { push = callback; return () => {} })
}
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal('window', { thebooth: bridge }) })

describe('동의 질문', () => {
  const asking: ErrorSharing = { available: true, consent: null, asking: true }
  let view: HookHarness
  const busy = vi.fn<(selector: string) => object | null>()
  const modal = () => findElement(view.tree, (item) => item.type === Modal)!
  const wait = async () => { await vi.advanceTimersByTimeAsync(600); await view.flush() }
  const press = async (label: string) => {
    (findElement(modal().props.footer as ReactNode, (item) => item.props.children === label)!.props.onClick as () => void)()
    await vi.advanceTimersByTimeAsync(0); await view.flush()
  }
  beforeEach(async () => {
    vi.useFakeTimers()
    busy.mockReset().mockReturnValue(null)
    vi.stubGlobal('document', { querySelector: busy })
    view = new HookHarness(() => ErrorSharingQuestion())
    await view.flush()
  })
  afterEach(() => { view.unmount(); vi.useRealTimers(); vi.unstubAllGlobals() })

  it.each([['보내기', true], ['보내지 않기', false]] as const)('오류가 난 뒤에만 묻고, %s를 고르면 저장하고 닫는다', async (label, on) => {
    await wait()
    expect(modal().props.isOpen).toBe(false)
    push(asking); await view.flush(); await wait()
    expect(modal().props.isOpen).toBe(true)
    await press(label)
    expect(bridge.setErrorSharing).toHaveBeenCalledExactlyOnceWith(on)
    push({ available: true, consent: on ? 'on' : 'off', asking: false }); await view.flush(); await wait()
    expect(modal().props.isOpen).toBe(false)
  })

  it('다른 창이나 연습 화면이 떠 있으면 닫힌 뒤에 묻는다', async () => {
    busy.mockReturnValue({})
    push(asking); await view.flush(); await wait()
    expect(modal().props.isOpen).toBe(false)
    expect(busy.mock.calls[0][0]).toContain('[data-no-interrupt]')
    busy.mockReturnValue(null); await wait()
    expect(modal().props.isOpen).toBe(true)
  })

  it('답하지 않고 닫으면 저장하지 않고 다시 묻지 않는다', async () => {
    push(asking); await view.flush(); await wait()
    ;(modal().props.onClose as () => void)(); await view.flush(); await wait()
    push({ ...asking }); await view.flush(); await wait()
    expect(modal().props.isOpen).toBe(false)
    expect(bridge.setErrorSharing).not.toHaveBeenCalled()
  })

  it('답을 저장하지 못하면 창을 둔 채 알린다', async () => {
    push(asking); await view.flush(); await wait()
    bridge.setErrorSharing.mockRejectedValueOnce(new Error('저장 실패'))
    await press('보내기')
    expect(modal().props.isOpen).toBe(true)
    expect(findElement(modal().props.children as ReactNode, (item) => item.props.role === 'alert')).toBeDefined()
  })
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
