import { useRef, useState } from 'react'
import { reportFailure } from '@shared/reportFailure'
import { showNotice } from '@/components/notice'
import { useChoice } from '@/components/useChoice'
import type { LeaveDecision, LeaveReason } from '@/features/editor/leaveGuards'
import { projectFileName } from '@/features/editor/projectSave'
import { startHolds } from '@/features/editor/startHolds'
import { recordingDesk } from '@/features/practice/recording/recordingDesk'
import { useLatestRef } from '@/hooks/useLatestRef'
import { useUnmount } from '@/hooks/useUnmount'
import { cancelClose } from '@/lib/projectFile'
import { interval } from '@/lib/scheduler'
import { LEAVE_FAILED, PROJECT_SAVING } from './notices'
import type { EditorSession } from './useEditorSession'

type LeaveOutcome = 'left' | 'cancelled' | 'blocked'
type Next = () => void | Promise<void>

const HELD_CLOSE_POLL_MS = 250

interface LeaveFlowOptions {
  session: EditorSession
  settings: { open: boolean; setOpen: (open: boolean) => void }
  onSettled: () => void
}

export function useLeaveFlow({ session, settings, onSettled }: LeaveFlowOptions) {
  const { leaveGuards } = session
  const [leaving, setLeaving] = useState(false)
  const asking = useRef(false)
  const settled = useLatestRef(onSettled)
  const { choose, dialog } = useChoice<'save' | 'discard'>()
  const heldClose = useRef<(() => void) | null>(null)
  useUnmount(() => heldClose.current?.())

  function projectBlocked(): string | null {
    return session.project()?.saving() ? PROJECT_SAVING : null
  }
  async function confirmRecording(reason: LeaveReason): Promise<boolean> {
    const left = recordingDesk.anyUnsaved()
    if (left === null || leaveGuards.unsaved()) return true
    const close = reason === 'close'
    const choice = await choose({
      title: '녹음 버리기',
      message: `내보내지 않은 녹음을 버리고 ${close ? '닫을까요?' : '이동할까요?'}`,
      options: [{ value: 'discard', label: close ? '버리고 닫기' : '버리고 이동', primary: true }]
    })
    if (choice !== 'discard') return false
    recordingDesk.discard(left)
    return true
  }
  async function confirmProject(): Promise<LeaveDecision> {
    const handle = session.project()
    if (!handle) return true
    const blocked = projectBlocked()
    if (blocked !== null) return { blocked }
    const status = handle.status()
    if (!status?.dirty) return true
    const name = status.path ? projectFileName(status.path) : status.title.trim() || '제목 없음'
    const choice = await choose({
      title: '저장하지 않은 변경',
      message: `"${name}"의 변경 내용을 프로젝트 파일에 저장할까요?`,
      note: status.path ? undefined : '아직 저장한 적 없는 프로젝트예요. 저장하면 저장할 위치를 고릅니다.',
      options: [{ value: 'discard', label: '저장 안 함' }, { value: 'save', label: '저장', primary: true }]
    })
    if (choice === 'save') return handle.save({ prepare: leaveGuards.settle })
    return choice === 'discard'
  }
  async function confirm(next: Next, reason: LeaveReason): Promise<LeaveOutcome> {
    if (!session.currentId()) { await next(); return 'left' }
    asking.current = true; setLeaving(true)
    const previousSettings = settings.open
    settings.setOpen(false)
    let decision: LeaveDecision
    try { decision = await leaveGuards.confirm(async (asked) => await confirmRecording(asked) ? confirmProject() : false, reason, projectBlocked) }
    catch (failure) { reportFailure('[project] 떠나기 확인 실패', failure); decision = { blocked: LEAVE_FAILED } }
    finally { asking.current = false; setLeaving(false) }
    if (decision !== true) {
      settings.setOpen(previousSettings)
      if (typeof decision === 'object') {
        if (decision.blocked) showNotice(decision.blocked)
        return 'blocked'
      }
      return 'cancelled'
    }
    await next()
    return 'left'
  }
  async function leaveThen(next: Next, reason: LeaveReason = 'navigate'): Promise<LeaveOutcome> {
    if (asking.current && session.currentId()) return 'blocked'
    const allowStart = startHolds.hold()
    let closing = false
    try {
      const outcome = await confirm(next, reason)
      closing = reason === 'close' && outcome === 'left'
      settled.current()
      return outcome
    } finally { if (!closing) allowStart() }
  }
  function blocked(): boolean {
    return asking.current || (session.project()?.saving() ?? false) || leaveGuards.busy()
  }
  function holdClose(): void {
    if (heldClose.current !== null) return
    const check = () => {
      if (blocked()) return
      heldClose.current?.(); heldClose.current = null
      void cancelClose().catch((reason: unknown) => reportFailure('[project] 닫기 대기 비우기 실패', reason))
    }
    heldClose.current = interval(check, HELD_CLOSE_POLL_MS)
    check()
  }
  async function saveProject(as: boolean): Promise<void> {
    if (asking.current) return
    await session.project()?.save({ as, prepare: leaveGuards.flush })
  }
  return { leaving, dialog, asking: () => asking.current, leaveThen, holdClose, saveProject }
}
export type LeaveFlow = ReturnType<typeof useLeaveFlow>
