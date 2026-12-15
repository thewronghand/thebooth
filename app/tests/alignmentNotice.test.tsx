import { afterEach, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { findElement, HookHarness } from './hookHarness'

const shared = vi.hoisted(() => ({ showAlignmentLog: vi.fn<(path: string) => Promise<void>>() }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/lib/bridge', () => ({ bridge: () => ({ showAlignmentLog: shared.showAlignmentLog }) }))
import { Modal } from '@thewrong/ui'
import { AlignmentHelp } from '@/features/songs/AlignmentHelp'
import { AlignmentNotice } from '@/features/songs/AlignmentNotice'
import { IconAction } from '@/features/songs/IconAction'
import { misalignedLines } from '@/features/songs/songLogic'

const openLog = (tree: ReactNode) => findElement(tree, (item) => item.props.children === '정렬 기록 열기')
let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined; shared.showAlignmentLog.mockReset() })
async function render(props: Parameters<typeof AlignmentNotice>[0]): Promise<ReactNode> {
  harness = new HookHarness(() => AlignmentNotice(props)); await harness.flush()
  return harness.tree
}

const failure = { kind: 'alignment' as const, reason: 'short', message: '긴 설명', suggestions: ['긴 제안'], failed_blocks: [12, 14, 15, 17], short_blocks: [11, 13, 20], suspects: [{ block: 30 }], log_path: null }

it('실패하면 상태 한 줄 옆에 자세히 보기 버튼만 둔다', async () => {
  const tree = await render({ label: '가사 정렬 실패', failure, logPath: '/logs/a.log' })
  expect(findElement(tree, (item) => item.type === 'p')?.props.children).toBe('가사 정렬 실패')
  expect(findElement(tree, (item) => item.type === AlignmentHelp)?.props.failure).toBe(failure)
  expect(openLog(tree)).toBeDefined()
})

it('실패도 기록도 없으면 상태 글만 남는다', async () => {
  const tree = await render({ label: '가사 3줄 · 정렬 완료', failure: null })
  expect(findElement(tree, (item) => item.type === AlignmentHelp)).toBeUndefined()
  expect(openLog(tree)).toBeUndefined()
})

it('자세히 보기를 누르면 어긋난 줄을 모달로 보이고 닫을 수 있다', async () => {
  harness = new HookHarness(() => AlignmentHelp({ failure })); await harness.flush()
  const modal = () => findElement(harness!.tree, (item) => item.type === Modal)!
  expect(modal().props.isOpen).toBe(false)
  ;(findElement(harness.tree, (item) => item.type === IconAction)!.props.onClick as () => void)(); await harness.flush()
  expect(modal().props.isOpen).toBe(true)
  expect(findElement(modal().props.children as ReactNode, (item) => item.type === 'p')?.props.children).toEqual(['어긋난 줄: ', '11~15, 17, 20'])
  ;(modal().props.onClose as () => void)(); await harness.flush()
  expect(modal().props.isOpen).toBe(false)
})

it('기록을 열지 못하면 알리고, 다시 열리면 알림을 지운다', async () => {
  shared.showAlignmentLog.mockRejectedValueOnce(new Error()).mockResolvedValueOnce()
  await render({ label: '가사 정렬 실패', failure: null, logPath: '/logs/a.log' })
  const open = async () => { (findElement(harness!.tree, (item) => item.props.children === '정렬 기록 열기')!.props.onClick as () => void)(); await harness!.flush() }
  const alert = () => findElement(harness!.tree, (item) => item.props.role === 'alert')
  await open(); expect(shared.showAlignmentLog).toHaveBeenCalledWith('/logs/a.log'); expect(alert()?.props.children).toBe('정렬 기록을 열 수 없습니다.')
  await open(); expect(alert()).toBeUndefined()
})

it('어긋난 줄은 못 맞춘 줄과 짧게 잡힌 줄만 합쳐 이어진 번호를 범위로 줄인다', () => {
  expect(misalignedLines(failure)).toBe('11~15, 17, 20')
  expect(misalignedLines({ ...failure, failed_blocks: [], short_blocks: undefined })).toBe('')
})
