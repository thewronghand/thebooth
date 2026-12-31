import { Modal } from '@thewrong/ui'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppQuestions } from '@/features/questions/AppQuestions'
import { QuestionWindow, type AppQuestion } from '@/features/questions/QuestionWindow'
import { UsageSharingSetting } from '@/features/usage/UsageSharingSetting'
import type { ErrorSharing } from '@shared/errorReport'
import type { UsageSharing } from '@shared/usageSharing'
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
let pushUsage: (state: UsageSharing) => void = () => {}
const bridge = {
  getErrorSharing: vi.fn(async (): Promise<ErrorSharing> => ({ available: true, consent: null, asking: null })),
  setErrorSharing: vi.fn(async () => ({ available: true, consent: 'on', asking: null })),
  onErrorSharing: vi.fn((callback: (state: ErrorSharing) => void) => { push = callback; return () => {} }),
  getUsageSharing: vi.fn(async (): Promise<UsageSharing> => ({ available: false, consent: null })),
  setUsageSharing: vi.fn(async () => ({ available: true, consent: 'on' })),
  onUsageSharing: vi.fn((callback: (state: UsageSharing) => void) => { pushUsage = callback; return () => {} })
}
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal('window', { thebooth: bridge }) })

const drawQuestions = () => {
  const { type, props } = AppQuestions() as ReactElement<{ questions: AppQuestion[] }>
  return (type as typeof QuestionWindow)(props)
}

describe('동의 질문', () => {
  const asking: ErrorSharing = { available: true, consent: null, asking: 'first' }
  let view: HookHarness
  const modal = () => findElement(view.tree, (item) => item.type === Modal)!
  const shownTitle = () => { const found = findElement(view.tree, (item) => item.type === Modal); return found?.props.open ? found.props.title : null }
  const busy = vi.fn<(selector: string) => object | null>()
  const wait = async () => { await vi.advanceTimersByTimeAsync(600); await view.flush() }
  const press = async (label: string) => {
    (findElement(modal().props.footer as ReactNode, (item) => item.props.children === label)!.props.onClick as () => void)()
    await vi.advanceTimersByTimeAsync(0); await view.flush()
  }
  beforeEach(async () => {
    vi.useFakeTimers()
    busy.mockReset().mockReturnValue(null)
    vi.stubGlobal('document', { querySelector: busy })
    view = new HookHarness(drawQuestions)
    await view.flush()
  })
  afterEach(() => { view.unmount(); vi.useRealTimers(); vi.unstubAllGlobals() })

  it.each([['보내기', true], ['보내지 않기', false]] as const)('오류가 난 뒤에만 묻고, %s를 고르면 저장하고 닫는다', async (label, on) => {
    await wait()
    expect(shownTitle()).toBeNull()
    push(asking); await view.flush(); await wait()
    expect(shownTitle()).not.toBeNull()
    await press(label)
    expect(bridge.setErrorSharing).toHaveBeenCalledExactlyOnceWith(on)
    push({ available: true, consent: on ? 'on' : 'off', asking: null }); await view.flush(); await wait()
    expect(shownTitle()).toBeNull()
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
    expect(shownTitle()).toBeNull()
    expect(bridge.setErrorSharing).not.toHaveBeenCalled()
  })

  describe('사용 통계', () => {
    const unanswered: UsageSharing = { available: true, consent: null }
    const mainScreen = (shown: boolean) => busy.mockImplementation((selector) => shown && selector === '[data-main-screen]' ? {} : null)

    it.each([['보내기', true], ['보내지 않기', false]] as const)('정한 문구로 묻고, %s를 고르면 저장하고 닫는다', async (label, on) => {
      mainScreen(true)
      pushUsage(unanswered); await view.flush(); await wait()
      expect(shownTitle()).toBe('사용 통계를 보낼까요?')
      expect(words(modal().props.children as ReactNode)).toEqual([
        '버전별 사용 현황과 오류의 영향 범위를 파악하기 위해 익명 통계를 수집합니다.',
        '(그리고 몇 명이 쓰는지 알고 싶어요 🥺',
        '누군가 제가 만든 앱을 쓰고 있다는 사실만으로도 큰 힘이 돼요! 💪)',
        '앱을 켠 시각, 앱 버전, 무작위로 만든 번호를 Sentry로 보내요',
        '오류 정보 보내기를 켜 두었다면, 오류에도 이 번호를 함께 보내요',
        '곡, 가수, 가사, 파일 정보는 보내지 않아요',
        '환경설정에서 언제든 끌 수 있어요'
      ])
      await press(label)
      expect(bridge.setUsageSharing).toHaveBeenCalledExactlyOnceWith(on)
      pushUsage({ available: true, consent: on ? 'on' : 'off' }); await view.flush(); await wait()
      expect(shownTitle()).toBeNull()
    })

    it('실행 환경이나 폴더를 준비하는 동안에는 기다리고, 그동안 난 오류는 묻는다', async () => {
      mainScreen(false)
      pushUsage(unanswered); await view.flush(); await wait()
      expect(shownTitle()).toBeNull()
      push(asking); await view.flush(); await wait()
      expect(shownTitle()).toBe('오류 정보를 보낼까요?')
      push({ available: true, consent: 'on', asking: null }); await view.flush()
      mainScreen(true); await wait()
      expect(shownTitle()).toBe('사용 통계를 보낼까요?')
    })

    it('그래픽카드 재동의를 먼저 묻고, 그 실행에서는 사용 통계를 묻지 않는다', async () => {
      mainScreen(true)
      pushUsage(unanswered); push({ ...asking, asking: 'renew' }); await view.flush(); await wait()
      expect(shownTitle()).toBe('오류 정보에 그래픽카드 정보도 보낼까요?')
      push({ available: true, consent: 'on', asking: null }); await view.flush(); await wait()
      expect(shownTitle()).toBeNull()
    })
  })

  it('다른 창이나 연습 화면이 떠 있으면 닫힌 뒤에 묻는다', async () => {
    busy.mockReturnValue({})
    push(asking); await view.flush(); await wait()
    expect(shownTitle()).toBeNull()
    expect(busy.mock.calls[0][0]).toContain('[data-no-interrupt]')
    busy.mockReturnValue(null); await wait()
    expect(shownTitle()).not.toBeNull()
  })

  it('답하지 않고 닫으면 저장하지 않고 다시 묻지 않는다', async () => {
    push(asking); await view.flush(); await wait()
    ;(modal().props.onClose as () => void)(); await view.flush(); await wait()
    push({ ...asking }); await view.flush(); await wait()
    expect(shownTitle()).toBeNull()
    expect(bridge.setErrorSharing).not.toHaveBeenCalled()
  })

  it('답을 저장하지 못하면 창을 둔 채 알린다', async () => {
    push(asking); await view.flush(); await wait()
    bridge.setErrorSharing.mockRejectedValueOnce(new Error('저장 실패'))
    await press('보내기')
    expect(shownTitle()).not.toBeNull()
    expect(findElement(modal().props.children as ReactNode, (item) => item.props.role === 'alert')).toBeDefined()
  })
})

describe('여러 질문', () => {
  const question = (id: string, atLaunch: boolean): AppQuestion => ({ id, atLaunch, title: id, no: '아니요', yes: '예', body: null, answer: vi.fn(async () => {}) })
  let view: HookHarness
  let questions: AppQuestion[] = []
  const modal = () => findElement(view.tree, (item) => item.type === Modal)
  const shown = () => modal()?.props.open ? modal()?.props.title : null
  const wait = async () => { await vi.advanceTimersByTimeAsync(600); await view.flush() }
  const ask = async (...next: AppQuestion[]) => { questions = next; view.changed(); await view.flush(); await wait() }
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('document', { querySelector: () => null })
    view = new HookHarness(() => QuestionWindow({ questions }))
  })
  afterEach(() => { view.unmount(); vi.useRealTimers(); vi.unstubAllGlobals() })

  it('켤 때 묻는 질문은 답하든 닫든 한 번 켤 때 하나만 띄운다', async () => {
    const [first, second] = [question('첫째', true), question('둘째', true)]
    await ask(first, second)
    expect(shown()).toBe('첫째')
    await ask(second)
    expect(shown()).toBeNull()

    view.unmount(); view = new HookHarness(() => QuestionWindow({ questions }))
    await ask(first, second)
    ;(modal()!.props.onClose as () => void)(); await view.flush(); await wait()
    expect(shown()).toBeNull()
  })

  it('켤 때 묻는 질문이 나온 뒤에도 일이 생겨 묻는 질문은 띄우되, 떠 있는 창이 닫힌 뒤에 띄운다', async () => {
    const [launch, event] = [question('켤 때', true), question('오류', false)]
    await ask(launch)
    await ask(event, launch)
    expect(shown()).toBe('켤 때')
    await ask(event)
    expect(shown()).toBe('오류')
  })

  it('앞 질문을 닫은 뒤에 난 저장 실패는 다음 질문 창에 보이지 않는다', async () => {
    let fail = () => {}
    const slow = { ...question('느린 질문', false), answer: () => new Promise((_resolve, reject) => { fail = () => reject(new Error('저장 실패')) }) }
    await ask(slow, question('다음', false))
    ;(findElement(modal()!.props.footer as ReactNode, (item) => item.props.children === '예')!.props.onClick as () => void)()
    ;(modal()!.props.onClose as () => void)(); await view.flush(); await wait()
    expect(shown()).toBe('다음')
    fail(); await wait()
    expect(findElement(modal()!.props.children as ReactNode, (item) => item.props.role === 'alert')).toBeUndefined()
  })
})

it('사용 통계 스위치는 지금 답을 보이고, 바꾸면 저장하며, 저장하지 못하면 알린다', async () => {
  const view = new HookHarness(() => UsageSharingSetting())
  await view.flush()
  expect(view.tree).toBeNull()
  pushUsage({ available: true, consent: 'on' }); await view.flush()
  const toggle = () => findElement(view.tree, (item) => 'onCheckedChange' in item.props)!.props
  expect(toggle().checked).toBe(true)
  bridge.setUsageSharing.mockRejectedValueOnce(new Error('저장 실패'))
  ;(toggle().onCheckedChange as (on: boolean) => void)(false)
  await vi.waitFor(async () => { await view.flush(); expect(findElement(view.tree, (item) => item.props.role === 'alert')).toBeDefined() })
  expect(bridge.setUsageSharing).toHaveBeenCalledExactlyOnceWith(false)
})
