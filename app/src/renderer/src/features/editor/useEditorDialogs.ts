import { useRef } from 'react'
import type { useConfirm } from '@/components/useConfirm'
import type { useConfirmToast } from '@/components/confirmToast'
import { showNotice } from '@/components/notice'
import { recordingDesk } from '@/features/practice/recording/recordingDesk'
import type { EditorProps, RemakeTarget } from './editorProps'
import type { LeaveDecision, LeaveReason } from './leaveGuards'
import { startHolds } from './startHolds'
import type { EditorWork } from './unsavedWork'

interface UnsavedItem { text: string; batchim: boolean }
function unsavedPhrase(items: readonly (UnsavedItem | false)[]): string {
  const present = items.filter((item): item is UnsavedItem => item !== false)
  return present.map((item, index) => item.text + (index === present.length - 1 ? item.batchim ? '을' : '를' : index === present.length - 2 ? item.batchim ? '과' : '와' : ',')).join(' ')
}

interface Options extends Pick<EditorProps, 'visible' | 'busy' | 'onBack' | 'onOpenMake' | 'onOpenExport'> {
  confirm: ReturnType<typeof useConfirm>['confirm']
  confirmReset: ReturnType<typeof useConfirmToast>
  makeLabel: string
  guideSaving: boolean
  leavesElsewhere: boolean
  pause: () => void
}

export function useEditorDialogs({ song, edits, lyrics, writes }: EditorWork, { visible, busy, onBack, onOpenMake, onOpenExport, confirm, confirmReset, makeLabel, guideSaving, leavesElsewhere, pause }: Options) {
  const request = useRef(false)
  function begin(): () => void {
    request.current = true
    const allowStart = startHolds.hold()
    return () => { request.current = false; allowStart() }
  }
  function leaveBlocked(): string | null {
    if (edits.saving()) return '편집한 내용을 저장하는 중이라 지금은 이동할 수 없어요. 저장이 끝난 뒤 다시 시도해 주세요.'
    return request.current ? '' : null
  }
  async function confirmLeave(reason: LeaveReason = 'navigate'): Promise<LeaveDecision> {
    const blocked = leaveBlocked()
    if (blocked !== null) return { blocked }
    const timing = edits.dirtyCount > 0
    const lyricsChanged = lyrics.isOpen && lyrics.dirty
    const recording = recordingDesk.unsaved(song.id)
    if (!timing && !edits.notesDirty && !lyricsChanged && !recording) return true
    const end = begin()
    try {
      const what = unsavedPhrase([timing && { text: `블록 ${edits.dirtyCount}개의 타이밍`, batchim: true }, edits.notesDirty && { text: '음정', batchim: true }, lyricsChanged && { text: '가사', batchim: false }, recording && { text: '녹음', batchim: true }])
      const close = reason === 'close'
      return await confirm({ title: '편집기 닫기', message: `저장하지 않은 ${what} 버리고 ${close ? '닫을까요?' : '이동할까요?'}`, action: close ? '버리고 닫기' : '버리고 이동' })
    } finally { end() }
  }
  async function settled(): Promise<boolean> {
    const saved = await writes.settle()
    if (!saved) showNotice('바꾼 설정을 저장하지 못해 멈췄습니다. 설정을 확인한 뒤 다시 시도해 주세요.', 'danger')
    return saved
  }
  async function back(): Promise<void> {
    if (!visible || request.current || edits.saving()) return
    if (leavesElsewhere) { onBack(); return }
    if (await settled() && await confirmLeave() === true) { pause(); recordingDesk.discard(song.id); onBack() }
  }
  async function openAction(action: 'make' | 'export', target?: RemakeTarget): Promise<void> {
    if (!visible || guideSaving || (busy && song.job?.kind !== (action === 'export' ? 'export' : 'prepare')) || request.current || edits.saving()) return
    const end = begin()
    try {
      if (!await settled()) return
      if (edits.dirty && !await confirm(action === 'export' ? { title: '내보내기', message: `저장하지 않은 ${edits.dirtyWhat}은 내보내기에 반영되지 않습니다. 계속할까요?`, action: '계속' } : { title: makeLabel, message: `저장하지 않은 ${edits.dirtyWhat}이 있습니다. ${makeLabel}를 열까요?`, action: '열기' })) return
      if (action === 'export') onOpenExport?.(); else onOpenMake?.(target)
    } finally { end() }
  }
  function discard(): void {
    if (!edits.dirty || request.current || edits.saving()) return
    const what = [edits.dirtyCount > 0 && `블록 ${edits.dirtyCount}개`, edits.notesDirty && '음정'].filter(Boolean).join('와 ')
    confirmReset({ message: `저장하지 않은 ${what}의 수정을 되돌릴까요?`, action: '초기화', onConfirm: () => { if (request.current || edits.saving()) return; edits.discard() } })
  }
  async function openLyrics(): Promise<void> {
    if (!visible || busy || request.current || edits.saving()) return
    const end = begin()
    try {
      if (edits.dirtyCount && !await confirm({ title: '가사 편집', message: '가사를 정렬하면 저장하지 않은 타이밍이 바뀔 수 있습니다. 가사 편집을 열까요?', action: '열기' })) return
      lyrics.open()
    } finally { end() }
  }
  async function closeLyrics(): Promise<void> {
    if (request.current) return
    const end = begin()
    try {
      if (lyrics.submitting) { lyrics.warnCloseWhileRunning({ label: '가사 저장하기', onClose: lyrics.close }); return }
      if (lyrics.dirty && !await confirm({ title: '가사 편집 닫기', message: '저장하지 않은 가사가 있습니다. 닫을까요?', action: '닫기' })) return
      lyrics.close()
    } finally { end() }
  }
  return { asking: () => request.current, leaveBlocked, confirmLeave, back, openAction, discard, openLyrics, closeLyrics }
}

export type EditorDialogs = ReturnType<typeof useEditorDialogs>
