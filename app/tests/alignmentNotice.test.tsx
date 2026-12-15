import { afterEach, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { findElement, HookHarness } from './hookHarness'

const shared = vi.hoisted(() => ({ showAlignmentLog: vi.fn<(path: string) => Promise<void>>() }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/lib/bridge', () => ({ bridge: () => ({ showAlignmentLog: shared.showAlignmentLog }) }))
import { InfoTip } from '@/components/InfoTip'
import { AlignmentNotice } from '@/features/songs/AlignmentNotice'
import { IconAction } from '@/features/songs/IconAction'
import { alignmentFailureDetail } from '@/features/songs/songLogic'

let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined; shared.showAlignmentLog.mockReset() })
async function render(props: Parameters<typeof AlignmentNotice>[0]): Promise<ReactNode> {
  harness = new HookHarness(() => AlignmentNotice(props)); await harness.flush()
  return harness.tree
}

it('상태 한 줄만 보이고 상세는 인포 툴팁에, 기록은 아이콘 버튼에 둔다', async () => {
  const tree = await render({ label: '가사 정렬 실패', detail: '어긋난 줄: 3.', logPath: '/logs/a.log' })
  expect(findElement(tree, (item) => item.type === 'p')?.props.children).toBe('가사 정렬 실패')
  expect(findElement(tree, (item) => item.type === InfoTip)?.props.description).toBe('어긋난 줄: 3.')
  expect(findElement(tree, (item) => item.type === IconAction)?.props.label).toBe('정렬 기록 열기')
})

it('상세와 기록이 없으면 상태 글만 남는다', async () => {
  const tree = await render({ label: '가사 3줄 · 정렬 완료', detail: null, logPath: null })
  expect(findElement(tree, (item) => item.type === InfoTip)).toBeUndefined()
  expect(findElement(tree, (item) => item.type === IconAction)).toBeUndefined()
})

it('기록을 열지 못하면 알리고, 다시 열리면 알림을 지운다', async () => {
  shared.showAlignmentLog.mockRejectedValueOnce(new Error()).mockResolvedValueOnce()
  await render({ label: '가사 정렬 실패', detail: null, logPath: '/logs/a.log' })
  const open = async () => { (findElement(harness!.tree, (item) => item.type === IconAction)!.props.onClick as () => void)(); await harness!.flush() }
  const alert = () => findElement(harness!.tree, (item) => item.props.role === 'alert')
  await open(); expect(shared.showAlignmentLog).toHaveBeenCalledWith('/logs/a.log'); expect(alert()?.props.children).toBe('정렬 기록을 열 수 없습니다.')
  await open(); expect(alert()).toBeUndefined()
})

it('어긋난 줄은 실패와 확인 권장을 합쳐 이어진 번호를 범위로 줄인다', () => {
  const issue = { kind: 'alignment' as const, reason: 'short', message: '긴 설명', suggestions: ['긴 제안'], failed_blocks: [12, 14, 15, 17], suspects: [{ block: 11 }, { block: 13 }, { block: 20 }], log_path: null }
  expect(alignmentFailureDetail(issue)).toBe('어긋난 줄: 11~15, 17, 20. 가사 순서와 빠진 줄을 확인해 보세요.')
  expect(alignmentFailureDetail({ ...issue, failed_blocks: [], suspects: [] })).toBe('가사 순서와 빠진 줄을 확인해 보세요.')
})
