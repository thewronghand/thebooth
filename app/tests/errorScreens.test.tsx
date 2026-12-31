import { Modal } from '@thewrong/ui'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CrashBoundary, CrashScreen } from '@/features/errors/CrashScreen'
import { ErrorBoundary } from '@/features/errors/ErrorBoundary'
import { ErrorSharingQuestion } from '@/features/errors/ErrorSharingQuestion'
import { ErrorSharingSetting } from '@/features/errors/ErrorSharingSetting'
import { ModalBoundary, ModalFailure } from '@/features/errors/ModalBoundary'
import { PanelBoundary, PanelFailure } from '@/features/errors/PanelBoundary'
import { captureErrors } from '@/lib/errorCapture'
import type { ErrorSharing } from '@shared/errorReport'
import { reportFailure, sendFailuresTo } from '@shared/reportFailure'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))

const GPU_ITEMS = ['그래픽카드 모델명', '메모리 크기', '드라이버 버전', '오류 번호']
function words(node: ReactNode): string[] {
  if (Array.isArray(node)) return (node as ReactNode[]).flatMap(words)
  if (typeof node === 'string') return [node]
  if (typeof node !== 'object' || node === null || !('props' in node)) return []
  if (typeof node.type === 'function' && node.type.length === 0) return words((node.type as () => ReactNode)())
  return words((node.props as { children?: ReactNode }).children)
}

let push: (state: ErrorSharing) => void = () => {}
const bridge = {
  reportError: vi.fn(async () => {}), copyErrorInfo: vi.fn(async () => {}), openFeedback: vi.fn(async () => {}), reloadWindow: vi.fn(async () => {}), screenLost: vi.fn(async () => {}), setWindowLayout: vi.fn(async () => {}),
  getErrorSharing: vi.fn(async (): Promise<ErrorSharing> => ({ available: true, consent: null, asking: null })),
  setErrorSharing: vi.fn(async () => ({ available: true, consent: 'on', asking: null })),
  onErrorSharing: vi.fn((callback: (state: ErrorSharing) => void) => { push = callback; return () => {} })
}
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal('window', { thebooth: bridge }) })

describe('동의 질문', () => {
  const asking: ErrorSharing = { available: true, consent: null, asking: 'first' }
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
    expect(modal().props.open).toBe(false)
    push(asking); await view.flush(); await wait()
    expect(modal().props.open).toBe(true)
    await press(label)
    expect(bridge.setErrorSharing).toHaveBeenCalledExactlyOnceWith(on)
    push({ available: true, consent: on ? 'on' : 'off', asking: null }); await view.flush(); await wait()
    expect(modal().props.open).toBe(false)
  })

  it.each([['동의', true], ['동의하지 않고 끄기', false]] as const)('전부터 켜 둔 사람에게는 더 보내는 항목을 보이고, %s를 고르면 저장하고 닫는다', async (label, on) => {
    push({ ...asking, asking: 'renew' }); await view.flush(); await wait()
    expect(modal().props).toMatchObject({ open: true, title: '오류 정보에 그래픽카드 정보도 보낼까요?' })
    await press(label)
    expect(bridge.setErrorSharing).toHaveBeenCalledExactlyOnceWith(on)
    push({ available: true, consent: on ? 'on' : 'off', asking: null }); await view.flush()
    expect(modal().props).toMatchObject({ open: false, title: '오류 정보에 그래픽카드 정보도 보낼까요?' })
  })

  it('재동의 창은 정한 문구를 모두 보인다', async () => {
    push({ ...asking, asking: 'renew' }); await view.flush(); await wait()
    expect(words(modal().props.children as ReactNode)).toEqual([
      '그래픽카드에서 어떤 오류가 발생했는지 모르면 고치기 어려워요',
      '앞으로 그래픽카드 오류가 나면 다음의 정보를 함께 보내요', ...GPU_ITEMS,
      '동의하지 않으면 오류 정보 보내기가 꺼져요',
      '환경설정에서 다시 켤 수 있어요. 이 경우에는 추가 동의를 받지 않아요'
    ])
  })

  it('처음 묻는 창도 그래픽카드 오류 때 보내는 항목을 알린다', async () => {
    push(asking); await view.flush(); await wait()
    const shown = words(modal().props.children as ReactNode).join('\n')
    for (const item of GPU_ITEMS) expect(shown).toContain(item)
  })

  it('재동의를 답하지 않고 닫으면 그 실행 동안 오류가 나도 다시 묻지 않는다', async () => {
    push({ ...asking, asking: 'renew' }); await view.flush(); await wait()
    ;(modal().props.onClose as () => void)(); await view.flush()
    push({ ...asking, asking: 'renew' }); await view.flush(); await wait()
    expect(modal().props.open).toBe(false)
    expect(bridge.setErrorSharing).not.toHaveBeenCalled()
  })

  it('다른 창이나 연습 화면이 떠 있으면 닫힌 뒤에 묻는다', async () => {
    busy.mockReturnValue({})
    push(asking); await view.flush(); await wait()
    expect(modal().props.open).toBe(false)
    expect(busy.mock.calls[0][0]).toContain('[data-no-interrupt]')
    busy.mockReturnValue(null); await wait()
    expect(modal().props.open).toBe(true)
  })

  it('답하지 않고 닫으면 저장하지 않고 다시 묻지 않는다', async () => {
    push(asking); await view.flush(); await wait()
    ;(modal().props.onClose as () => void)(); await view.flush(); await wait()
    push({ ...asking }); await view.flush(); await wait()
    expect(modal().props.open).toBe(false)
    expect(bridge.setErrorSharing).not.toHaveBeenCalled()
  })

  it('답을 저장하지 못하면 창을 둔 채 알린다', async () => {
    push(asking); await view.flush(); await wait()
    bridge.setErrorSharing.mockRejectedValueOnce(new Error('저장 실패'))
    await press('보내기')
    expect(modal().props.open).toBe(true)
    expect(findElement(modal().props.children as ReactNode, (item) => item.props.role === 'alert')).toBeDefined()
  })
})

it('보낼 수 없는 빌드에서는 설정을 숨기고, 보낼 수 있으면 지금 답을 보인다', async () => {
  const view = new HookHarness(() => ErrorSharingSetting())
  await view.flush()
  const checked = () => findElement(view.tree, (item) => 'onCheckedChange' in item.props)!.props.checked
  expect(checked()).toBe(false)
  const tip = String(findElement(view.tree, (item) => item.props.label === '오류 정보 보내기 설명')!.props.description)
  for (const item of GPU_ITEMS) expect(tip).toContain(item)
  push({ available: true, consent: 'on', asking: null }); await view.flush()
  expect(checked()).toBe(true)
  push({ available: false, consent: null, asking: null }); await view.flush()
  expect(view.tree).toBeNull()
})

it('화면을 그리다 오류가 나면 빈 화면 대신 다시 열기와 오류 정보 복사를 보인다', async () => {
  const { type: Boundary, props } = CrashBoundary({ children: '정상' }) as ReactElement<ConstructorParameters<typeof ErrorBoundary>[0]>
  expect(Boundary).toBe(ErrorBoundary)
  const boundary = new ErrorBoundary(props)
  expect(boundary.render()).toBe('정상')
  boundary.state = ErrorBoundary.getDerivedStateFromError()
  expect((boundary.render() as ReactElement).type).toBe(CrashScreen)
  boundary.componentDidCatch(); await vi.waitFor(() => expect(bridge.screenLost).toHaveBeenCalledOnce())
  const view = new HookHarness(() => CrashScreen())
  await view.flush()
  const press = (label: string) => findElement(view.tree, (item) => item.props.children === label)!.props.onClick as () => void
  press('다시 열기')(); expect(bridge.reloadWindow).toHaveBeenCalledOnce()
  press('의견 보내기')(); expect(bridge.openFeedback).toHaveBeenCalledWith(true)
  press('오류 정보 복사')(); await view.flush()
  expect(bridge.copyErrorInfo).toHaveBeenCalledOnce()
  expect(findElement(view.tree, (item) => item.props.children === '오류 정보를 복사했습니다')).toBeDefined()
})

describe('일부만 깨졌을 때', () => {
  const shown = (node: ReactNode): ReactNode => {
    if (typeof node !== 'object' || node === null || !('type' in node) || typeof node.type !== 'function') return node
    return shown((node.type as (props: unknown) => ReactNode)(node.props))
  }
  type Boundary = ReactElement<ConstructorParameters<typeof ErrorBoundary>[0]>
  const crash = (element: ReactElement): ErrorBoundary => {
    const boundary = new ErrorBoundary((element as Boundary).props)
    vi.spyOn(boundary, 'setState').mockImplementation((next) => { Object.assign(boundary.state, next) })
    expect(shown(boundary.render())).toBe('정상')
    boundary.state = ErrorBoundary.getDerivedStateFromError()
    boundary.componentDidCatch()
    return boundary
  }
  const press = (tree: ReactNode, label: string) => (findElement(tree, (item) => item.props.children === label)!.props.onClick as () => void)()

  it('깨진 칸에만 안내를 보이고, 다시 시도하면 원래 내용을 그린다', async () => {
    const boundary = crash(PanelBoundary({ message: '타임라인을 표시하지 못했습니다.', children: '정상' }))
    const failure = boundary.render() as ReactElement<Parameters<typeof PanelFailure>[0]>
    expect(failure.type).toBe(PanelFailure)
    const view = new HookHarness(() => PanelFailure(failure.props)); await view.flush()
    press(view.tree, '오류 정보 복사'); expect(bridge.copyErrorInfo).toHaveBeenCalledOnce()
    press(view.tree, '다시 시도')
    expect(shown(boundary.render())).toBe('정상')
    expect(bridge.screenLost).not.toHaveBeenCalled()
  })

  it('깨진 모달은 닫을 수 있고, 닫으면 다음에 열 때 다시 그린다', async () => {
    const onClose = vi.fn()
    const boundary = crash(ModalBoundary({ open: true, onClose, children: '정상' }))
    const failure = boundary.render() as ReactElement<Parameters<typeof ModalFailure>[0]>
    const view = new HookHarness(() => ModalFailure(failure.props)); await view.flush()
    const modal = findElement(view.tree, (item) => item.type === Modal)!
    expect(modal.props.open).toBe(true)
    press(modal.props.footer as ReactNode, '닫기')
    expect(onClose).toHaveBeenCalledOnce()
    expect(shown(boundary.render())).toBe('정상')
    expect(bridge.screenLost).not.toHaveBeenCalled()
  })
})

it('잡히지 않은 오류는 오류로, 처리한 실패는 경고로 알린다', () => {
  vi.stubGlobal('ErrorEvent', class extends Event { constructor(type: string, readonly error: unknown) { super(type) } })
  vi.stubGlobal('PromiseRejectionEvent', class extends Event { constructor(type: string, readonly reason: unknown) { super(type) } })
  const silent = vi.spyOn(console, 'error').mockImplementation(() => {})
  const target = new EventTarget()
  try {
    captureErrors(target, 'renderer', (report) => { void (bridge.reportError as (report: unknown) => Promise<void>)(report) })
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
