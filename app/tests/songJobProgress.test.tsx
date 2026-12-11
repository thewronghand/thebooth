import { afterEach, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { findElement, HookHarness, type Element } from './hookHarness'
import { snapshot } from './fixtures'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import { ProgressBar } from '@/components/ProgressBar'
import { IconAction } from '@/features/songs/IconAction'
import type { JobSnapshot } from '@/lib/api'

const harnesses: HookHarness[] = []
afterEach(() => { for (const harness of harnesses.splice(0)) harness.unmount() })

async function render(job: JobSnapshot, compact = false): Promise<{ tree: ReactNode; onCancel: ReturnType<typeof vi.fn> }> {
  const onCancel = vi.fn()
  const harness = new HookHarness(() => SongJobProgress({ state: { snapshot: job, error: null, lastSequence: 0 }, fallback: null, onCancel, compact }))
  harnesses.push(harness); await harness.flush()
  return { tree: harness.tree, onCancel }
}
function progressRow(tree: ReactNode): Element {
  return findElement(tree, (item) => item.type === 'div' && Array.isArray(item.props.children) && (item.props.children as unknown[]).some((child) => (child as Element | null)?.type === IconAction) && findElement(item.props.children as ReactNode, (child) => child.type === ProgressBar) !== undefined)!
}

it('만들기 진행 중에는 진행 막대 오른쪽에 아이콘 취소 버튼을 두고, 누르면 취소한다', async () => {
  const { tree, onCancel } = await render(snapshot({ kind: 'make', status: 'running', stage: 'separate', progress: 0.4 }))
  const row = progressRow(tree)
  const children = (row.props.children as ReactNode[]).filter(Boolean) as Element[]
  expect(findElement(children[0], (item) => item.type === ProgressBar)?.props.value).toBe(0.4)
  expect(children.at(-1)?.type).toBe(IconAction)
  expect(children.at(-1)?.props).toMatchObject({ label: '취소', icon: 'close', danger: true, quiet: true, disabled: false })
  ;(children.at(-1)!.props.onClick as () => void)()
  expect(onCancel).toHaveBeenCalledOnce()
})

it('대기 중에도 같은 줄에 진행률 없는 막대와 취소 버튼을 두고, 취소를 요청하면 버튼을 끄고 이유를 보인다', async () => {
  const queued = progressRow((await render(snapshot({ kind: 'make', status: 'queued', progress: null }))).tree)
  expect(findElement(queued, (item) => item.type === ProgressBar)?.props.value).toBeNull()
  const cancelling = findElement((await render(snapshot({ kind: 'make', status: 'running', progress: 0.1, cancel_requested: true }))).tree, (item) => item.type === IconAction)!
  expect(cancelling.props).toMatchObject({ disabled: true, reason: '취소하는 중…' })
})

it('내보내기를 취소해도 완성된 파일이 남는다는 설명은 취소 버튼에만 달고, 만들기에는 달지 않는다', async () => {
  const description = '취소해도 완성된 파일은 남습니다.'
  const cancel = (tree: ReactNode) => findElement(tree, (item) => item.type === IconAction)!
  const exporting = (await render(snapshot({ kind: 'export', status: 'running', stage: 'render', progress: 0.4 }))).tree
  expect(cancel(exporting).props).toMatchObject({ label: '취소', description })
  expect(findElement(exporting, (item) => item.props.children === description)).toBeUndefined()
  expect(cancel((await render(snapshot({ kind: 'make', status: 'running', progress: 0.4 }))).tree).props.description).toBeUndefined()
})

it('끝난 작업에는 진행 막대도 취소 버튼도 두지 않는다', async () => {
  const { tree } = await render(snapshot({ kind: 'make', status: 'done', progress: 1 }))
  expect(findElement(tree, (item) => item.type === ProgressBar)).toBeUndefined()
  expect(findElement(tree, (item) => item.type === IconAction)).toBeUndefined()
})

it('머리 줄 진행 표시도 취소를 아이콘 버튼으로 둔다', async () => {
  const { tree } = await render(snapshot({ kind: 'make', status: 'running', progress: 0.5 }), true)
  expect(findElement(tree, (item) => item.type === IconAction)?.props).toMatchObject({ label: '취소', icon: 'close' })
})
