import { Modal } from '@thewrong/ui'
import { afterEach, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { Api } from '@/lib/api'
import { findElement, HookHarness } from './hookHarness'

const shared = vi.hoisted(() => ({ session: {} as Record<string, unknown> }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/features/songs/useSongController', () => ({ useSongController: () => shared.session }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))
import { ExportSession } from '@/features/songs/ExportSession'

let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined })

it('목록 내보내기의 조회 중과 오류를 모달 안에 표시하고 닫을 수 있다', async () => {
  const close = vi.fn()
  shared.session = { song: null, error: null }
  harness = new HookHarness(() => ExportSession({ api: {} as Api, id: 'song', onClose: close, onPrepare: () => {}, onChanged: () => {} }))
  await harness.flush()
  let modal = findElement(harness.tree, (item) => item.type === Modal && item.props.title === '내보내기')!
  expect(modal.props.isOpen).toBe(true)
  expect(findElement(modal.props.children as ReactNode, (item) => item.props.role === 'status')?.props.children).toBe('곡을 불러오는 중…')
  shared.session.error = '곡을 불러오지 못했습니다.'; harness.rerender(); await harness.flush()
  modal = findElement(harness.tree, (item) => item.type === Modal && item.props.title === '내보내기')!
  expect(findElement(modal.props.children as ReactNode, (item) => item.props.role === 'alert')?.props.children).toBe('곡을 불러오지 못했습니다.')
  ;(modal.props.onClose as () => void)(); expect(close).toHaveBeenCalledOnce()
})
