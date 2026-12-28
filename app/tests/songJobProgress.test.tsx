import { afterEach, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { findElement, HookHarness, type Element } from './hookHarness'
import { alignmentIssues, snapshot } from './fixtures'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import { ProgressBar } from '@/components/ProgressBar'
import { AlignmentHelpButton } from '@/features/songs/AlignmentHelp'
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

it('머리 줄은 작업과 단계 이름이 같으면 한 번만 쓴다', async () => {
  const line = async (patch: Partial<JobSnapshot>) => {
    const found = findElement((await render(snapshot({ status: 'running', ...patch }), true)).tree, (item) => item.type === 'span' && Array.isArray(item.props.children))!
    return (found.props.children as string[]).join('')
  }
  expect(await line({ kind: 'export', stage: 'export', progress: 0.35 })).toBe('내보내기 35%')
  expect(await line({ kind: 'export', stage: 'export', progress: null })).toBe('내보내기 진행 중')
  expect(await line({ kind: 'export', stage: 'render', progress: 0.35 })).toBe('내보내기 영상 만들기 35%')
  expect(await line({ kind: 'proxy', stage: 'proxy', progress: 0.35 })).toBe('미리보기 영상 만드는 중 35%')
  expect(await line({ kind: 'make', stage: null, progress: 0.35 })).toBe('만들기 진행 중 35%')
})

const alignmentFailed = (id: string) => snapshot({ id, kind: 'make', status: 'failed', error: '아주 긴 정렬 실패 설명', detail: alignmentIssues({ kind: 'alignment', reason: 'short', message: '아주 긴 정렬 실패 설명', suggestions: ['긴 제안'], failed_blocks: [2], suspects: [], log_path: null }) })
function header(first: JobSnapshot): { harness: HookHarness; show: (job: JobSnapshot) => Promise<void>; alert: () => ReactNode } {
  let job = first
  const harness = new HookHarness(() => SongJobProgress({ state: { snapshot: job, error: null, lastSequence: 0 }, fallback: null, onCancel: () => {}, compact: true, onAlignmentHelp: () => {} }))
  harnesses.push(harness)
  return { harness, show: async (next) => { job = next; harness.rerender(); await harness.flush() }, alert: () => findElement(harness.tree, (item) => item.props.role === 'alert')?.props.children as ReactNode }
}

it('머리 줄의 정렬 실패는 짧게 알리고 닫을 수 있으며, 다시 실패하면 다시 알린다', async () => {
  const { harness, show, alert } = header(snapshot({ id: 'a', kind: 'make', status: 'running', progress: 0.9 })); await harness.flush()
  await show(alignmentFailed('a'))
  expect(alert()).toBe('가사 정렬 실패')
  expect(findElement(harness.tree, (item) => item.type === AlignmentHelpButton)).toBeDefined()
  const close = findElement(harness.tree, (item) => item.type === IconAction && item.props.label === '닫기')!
  ;(close.props.onClick as () => void)(); await harness.flush()
  expect(harness.tree).toBeNull()
  await show(snapshot({ id: 'b', kind: 'make', status: 'running', progress: 0.1 })); await show(alignmentFailed('b'))
  expect(alert()).toBe('가사 정렬 실패')
})

it('곡을 다시 열었을 때 남아 있는 지난 정렬 실패는 머리 줄에 띄우지 않는다', async () => {
  const { harness, show } = header(alignmentFailed('old')); await harness.flush()
  expect(harness.tree).toBeNull()
  await show(snapshot({ id: 'proxy', kind: 'proxy', status: 'running' })); await show(alignmentFailed('old'))
  expect(harness.tree).toBeNull()
})

it('미리보기 영상 작업이 끼어들어도 닫지 않은 정렬 실패는 다시 보인다', async () => {
  const { harness, show, alert } = header(snapshot({ id: 'a', kind: 'make', status: 'running' })); await harness.flush()
  await show(alignmentFailed('a')); await show(snapshot({ id: 'p', kind: 'proxy', status: 'running' })); await show(alignmentFailed('a'))
  expect(alert()).toBe('가사 정렬 실패')
})

it('정렬이 아닌 실패는 머리 줄에 오류를 그대로 보인다', async () => {
  const { harness, alert } = header(snapshot({ id: 'c', kind: 'make', status: 'failed', error: '분리 실패' })); await harness.flush()
  expect(alert()).toBe('분리 실패')
})
