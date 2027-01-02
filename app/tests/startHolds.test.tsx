import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Api, Song } from '@/lib/api'
import { songOf } from './fixtures'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/components/notice', () => ({ showNotice: vi.fn() }))
import { createLeaveGuards } from '@/features/editor/leaveGuards'
import { useProjectSave, type ProjectHandle } from '@/features/editor/projectSave'
import type { EditorWork } from '@/features/editor/unsavedWork'
import { startHolds } from '@/features/editor/startHolds'
import { useAlignStart } from '@/features/editor/useAlignStart'
import { recordingDesk } from '@/features/practice/recording/recordingDesk'
import type { EditorSession } from '@/features/shell/useEditorSession'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLeaveFlow, type LeaveFlow } from '@/features/shell/useLeaveFlow'

const work = { edits: { dirty: false, pending: false }, screen: { opacity: { typing: false }, pending: false, saving: false }, titles: { typing: false, pending: false }, inputs: { drafted: false } } as unknown as EditorWork
const start = vi.fn()
const ready = { held: true, waitable: true, ready: true, phase: { kind: 'done' } as const, resume: () => {}, start }
const bridge = { saveProjectDialog: vi.fn(async (): Promise<string | null> => null), addRecentProject: vi.fn(async () => {}) }
let views: HookHarness[] = []
let flow: LeaveFlow
let project: ProjectHandle
let onSettled: () => void
let guards: ReturnType<typeof createLeaveGuards>

beforeEach(() => { start.mockClear(); onSettled = () => {}; guards = createLeaveGuards(); vi.stubGlobal('window', { thebooth: bridge }) })
afterEach(() => { for (const view of views.splice(0)) view.unmount(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

async function settle(): Promise<void> { for (let turn = 0; turn < 6; turn += 1) for (const view of views) await view.flush() }
async function mount(song: Song = songOf({ project_state: { id: 'p', path: null, dirty: true } })): Promise<void> {
  const session = { leaveGuards: guards, currentId: () => song.id, project: () => project } as unknown as EditorSession
  const api = { saveProject: async () => song } as unknown as Api
  views = [
    new HookHarness(() => { project = useProjectSave(api, song, () => {}); return null }),
    new HookHarness(() => { flow = useLeaveFlow({ session, settings: { open: false, setOpen: () => {} }, onSettled: () => onSettled() }); return flow.dialog })
  ]
  await settle()
}
async function startWhenFree(): Promise<void> {
  const view = new HookHarness(() => { useAlignStart(work, { alignWait: start.mock.calls.length > 0 ? undefined : ready, visible: true, busy: false, occupied: false }); return null })
  views.push(view); await settle()
}
const question = () => findElement(views[1].tree, (item) => item.type === Modal)!
async function answer(label: string): Promise<void> {
  ;(findElement(question().props.footer as ReactNode, (item) => item.props.children === label)!.props.onClick as () => void)(); await settle()
}

it('「저장하지 않은 변경」이 떠 있는 동안은 시작하지 않고, 취소하면 한 번 시작한다', async () => {
  await mount()
  const left = flow.leaveThen(() => {}); await settle(); await startWhenFree()
  expect(question().props).toMatchObject({ open: true, title: '저장하지 않은 변경' }); expect(start).not.toHaveBeenCalled()
  await answer('취소'); await expect(left).resolves.toBe('cancelled'); await settle()
  expect(start).toHaveBeenCalledOnce()
})

it('녹음 버리기를 묻는 동안도 시작하지 않는다', async () => {
  vi.spyOn(recordingDesk, 'anyUnsaved').mockReturnValue('song')
  await mount()
  void flow.leaveThen(() => {}); await settle(); await startWhenFree()
  expect(question().props.title).toBe('녹음 버리기'); expect(start).not.toHaveBeenCalled()
  await answer('취소'); await settle(); expect(start).toHaveBeenCalledOnce()
})

it('등록된 확인(만들기 진행 중 등)을 묻는 동안도 시작하지 않는다', async () => {
  let reply!: (value: boolean) => void
  guards.register({ ask: () => new Promise<boolean>((resolve) => { reply = resolve }) })
  await mount()
  void flow.leaveThen(() => {}); await settle(); await startWhenFree(); expect(start).not.toHaveBeenCalled()
  reply(false); await settle(); await settle(); expect(start).toHaveBeenCalledOnce()
})

it('나가기로 하면 다른 화면으로 넘어가는 일이 끝날 때까지 시작하지 않는다', async () => {
  let arrive!: () => void
  await mount()
  const left = flow.leaveThen(() => new Promise<void>((resolve) => { arrive = resolve })); await settle(); await startWhenFree()
  await answer('저장 안 함'); await settle()
  expect(start).not.toHaveBeenCalled()
  views.pop()!.unmount()
  arrive(); await expect(left).resolves.toBe('left'); await settle()
  expect(start).not.toHaveBeenCalled(); expect(startHolds.freeTurn()).not.toBeNull()
})

it('확인이 끝나자마자 이어지는 다음 떠나기 확인 사이에도 시작하지 않는다', async () => {
  await mount()
  let again = false
  onSettled = () => { if (!again) { again = true; void flow.leaveThen(() => {}) } }
  void flow.leaveThen(() => {}); await settle(); await startWhenFree()
  await answer('취소'); await settle()
  expect(question().props.open).toBe(true); expect(start).not.toHaveBeenCalled()
  await answer('취소'); await settle(); expect(start).toHaveBeenCalledOnce()
})

it('저장 위치를 고르고 저장하는 동안은 시작하지 않고, 끝나면 한 번 시작한다', async () => {
  let choose!: (path: string | null) => void
  bridge.saveProjectDialog.mockImplementationOnce(() => new Promise((resolve) => { choose = resolve }))
  await mount()
  const saving = project.save(); await settle(); await startWhenFree(); expect(start).not.toHaveBeenCalled()
  choose(null); await expect(saving).resolves.toBe(false); await settle()
  expect(start).toHaveBeenCalledOnce()
})

it('그린 뒤 시작하기 직전에 확인이 시작되면 시작하지 않고, 다시 그리기 전에 풀려도 시작이 빠지지 않는다', async () => {
  let release: (() => void) | undefined
  let shown = false
  views = [new HookHarness(() => {
    useApplyEffect(() => { if (shown) release = startHolds.hold() }, [shown])
    useAlignStart(work, { alignWait: shown ? ready : undefined, visible: true, busy: false, occupied: false })
    return null
  })]
  await settle()
  shown = true; views[0].rerender()
  const drawn = views[0].flush()
  expect(release).toBeDefined(); expect(start).not.toHaveBeenCalled()
  release!(); await drawn; await settle(); expect(start).toHaveBeenCalledOnce()
})

it('창을 닫기로 하면 창이 사라질 때까지 시작하지 않는다', async () => {
  await mount()
  const closed = flow.leaveThen(() => {}, 'close'); await settle(); await startWhenFree()
  await answer('저장 안 함'); await expect(closed).resolves.toBe('left'); await settle()
  expect(start).not.toHaveBeenCalled()
})
