import { afterEach, describe, expect, it, vi } from 'vitest'
import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))

import { useConfirm } from '@/components/useConfirm'

const message = '이 곡을 삭제할까요? 되살리려면 휴지통에서 꺼내야 합니다.'
let harness: HookHarness | undefined

afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

function dialog(tree: ReactNode): Element {
  const element = findElement(tree, (item) => item.type === Modal)
  if (!element) throw new Error('확인 창이 없습니다.')
  return element
}
function action(tree: ReactNode, name: string): Element {
  const element = findElement(dialog(tree).props.footer as ReactNode, (item) => item.props.children === name && typeof item.props.onClick === 'function')
  if (!element) throw new Error(`확인 창 버튼이 없습니다: ${name}`)
  return element
}
function click(element: Element): void { (element.props.onClick as () => void)() }

function mountConfirm(onConfirmed: () => void, onSettled?: (confirmed: boolean) => void): void {
  harness = new HookHarness(() => {
    const { confirm, dialog: view } = useConfirm()
    return <><button onClick={() => void confirm({ title: '곡 삭제', message, action: '삭제' }).then((accepted) => { onSettled?.(accepted); if (accepted) onConfirmed() })}>열기</button>{view}</>
  })
}
function openConfirm(): void {
  const trigger = findElement(harness!.tree, (item) => item.props.children === '열기')
  if (!trigger) throw new Error('열기 버튼이 없습니다.')
  click(trigger)
}

describe('공용 확인 창', () => {
  it.each([['취소', false], ['삭제', true]] as const)('중복 요청은 즉시 false이고 첫 요청은 %s로 끝난다', async (name, expected) => {
    let request: ReturnType<typeof useConfirm>['confirm'] | undefined
    harness = new HookHarness(() => {
      const confirmation = useConfirm()
      request = confirmation.confirm
      return confirmation.dialog
    })
    await harness.flush()
    const options = { title: '곡 삭제', message, action: '삭제' }
    const first = request!(options)
    const firstSettled = vi.fn()
    void first.then(firstSettled)
    const second = request!(options)
    const secondResult = await Promise.race([second, new Promise<string>((resolve) => setTimeout(() => resolve('대기 중'), 50))])
    expect(secondResult).toBe(false)
    expect(firstSettled).not.toHaveBeenCalled()
    await harness.flush()
    expect(dialog(harness.tree).props.isOpen).toBe(true)
    click(action(harness.tree, name))
    await expect(first).resolves.toBe(expected)
    expect(firstSettled).toHaveBeenCalledOnce()
    expect(firstSettled).toHaveBeenCalledWith(expected)
    await harness.flush()
    expect(dialog(harness.tree).props.isOpen).toBe(false)
  })

  it.each(['onDragOver', 'onDrop'] as const)('열린 창의 %s 이벤트를 부모로 전파하지 않는다', async (eventName) => {
    mountConfirm(vi.fn())
    await harness!.flush()
    openConfirm()
    await harness!.flush()
    const wrapper = findElement(harness!.tree, (item) => item.type === 'div' && Boolean(findElement(item.props.children as ReactNode, (child) => child.type === Modal)))
    expect(wrapper).toBeDefined()
    const preventDefault = vi.fn()
    const stopPropagation = vi.fn()
    const parent = vi.fn()
    const handler = wrapper?.props[eventName] as ((event: object) => void) | undefined
    handler?.({ preventDefault, stopPropagation, dataTransfer: { files: [{ name: 'song.mp3' }] } })
    if (!stopPropagation.mock.calls.length) parent()
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(stopPropagation).toHaveBeenCalledOnce()
    expect(parent).not.toHaveBeenCalled()
    expect(dialog(harness!.tree).props.isOpen).toBe(true)
  })

  it('확인을 선택하면 동작을 한 번 실행하고 중복 요청은 무시한다', async () => {
    const execute = vi.fn()
    mountConfirm(execute)
    await harness!.flush()
    openConfirm(); openConfirm()
    await harness!.flush()
    expect(dialog(harness!.tree).props.isOpen).toBe(true)
    expect(dialog(harness!.tree).props.children).toMatchObject({ props: { children: message } })
    expect(execute).not.toHaveBeenCalled()
    const confirm = action(harness!.tree, '삭제')
    click(confirm); click(confirm)
    await harness!.flush()
    expect(execute).toHaveBeenCalledOnce()
    expect(dialog(harness!.tree).props.isOpen).toBe(false)
  })

  it.each(['취소', '닫기'] as const)('%s 경로에서 동작하지 않고 다시 열 수 있다', async (kind) => {
    const execute = vi.fn()
    mountConfirm(execute)
    await harness!.flush()
    openConfirm()
    await harness!.flush()
    if (kind === '취소') click(action(harness!.tree, '취소'))
    else (dialog(harness!.tree).props.onClose as () => void)()
    await harness!.flush()
    expect(execute).not.toHaveBeenCalled()
    expect(dialog(harness!.tree).props.isOpen).toBe(false)
    openConfirm()
    await harness!.flush()
    expect(dialog(harness!.tree).props.isOpen).toBe(true)
    click(action(harness!.tree, '삭제'))
    await harness!.flush()
    expect(execute).toHaveBeenCalledOnce()
  })

  it('열린 상태에서 언마운트하면 대기 중인 요청을 취소한다', async () => {
    const execute = vi.fn()
    const settled = vi.fn()
    mountConfirm(execute, settled)
    await harness!.flush()
    openConfirm()
    await harness!.flush()
    harness!.unmount()
    await Promise.resolve(); await Promise.resolve()
    expect(execute).not.toHaveBeenCalled()
    expect(settled).toHaveBeenCalledOnce()
    expect(settled).toHaveBeenCalledWith(false)
  })

  it('확인 직후 창을 무효화하거나 언마운트하면 동작하지 않는다', async () => {
    const execute = vi.fn()
    mountConfirm(execute)
    await harness!.flush()
    openConfirm()
    await harness!.flush()
    click(action(harness!.tree, '삭제'))
    ;(dialog(harness!.tree).props.onClose as () => void)()
    await harness!.flush()
    expect(execute).not.toHaveBeenCalled()
    openConfirm()
    await harness!.flush()
    click(action(harness!.tree, '삭제'))
    harness!.unmount()
    await Promise.resolve(); await Promise.resolve()
    expect(execute).not.toHaveBeenCalled()
  })
})
