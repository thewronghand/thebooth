import { Button, TruncatedText } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import type { ReactNode, RefObject } from 'react'
import { IconAction } from '@/features/songs/IconAction'
import { exportDisabledReason, isFirstMake } from '@/features/songs/songLogic'
import { EDITOR_KEYS } from './editorKeys'
import type { EditorProps } from './editorProps'
import { EditorStatus } from './EditorStatus'
import { HeaderText } from './HeaderText'
import { RemakeMenu } from './RemakeMenu'
import type { EditorWork } from './unsavedWork'
import type { EditorDialogs } from './useEditorDialogs'
import type { Inspector } from './useInspector'

interface Header {
  headerRef: RefObject<HTMLElement | null>
  modeSwitch: ReactNode
  makeLabel: string
  guideSaving: boolean
  onChoose: (index: number) => void
}

export function editorHeader({ song, busy, jobProgress, jobError, project, sourceEntry, onOpenMake, onOpenExport, onSaveProject }: EditorProps, { edits, screen, titles, inputs }: EditorWork, dialogs: EditorDialogs, inspector: Inspector, { headerRef, modeSwitch, makeLabel, guideSaving, onChoose }: Header) {
  const typing = inputs.drafted || titles.typing || screen.opacity.typing || screen.saving
  const projectChanged = Boolean(onSaveProject && (project?.dirty || typing))
  const saveBlocked = edits.pending ? '저장하는 중입니다' : busy && (edits.dirty || !projectChanged) ? '작업 중에는 저장할 수 없습니다' : !edits.dirty && !projectChanged ? '저장할 변경이 없습니다' : null
  const sourceless = !song.source
  const firstMake = isFirstMake(song)
  const makeDisabled = sourceless || (busy && song.job?.kind !== 'prepare') || screen.pending || titles.pending
  const firstProblem = edits.problems[0]
  const problemBlockExists = firstProblem ? edits.rows.some((row) => row.index === firstProblem.index) : false
  return <header ref={headerRef} className="shrink-0 border-b border-slate-200 bg-surface px-3 py-2">
    <div className="flex flex-wrap items-center gap-2">
    <IconAction label="시작 화면" icon="back" disabled={edits.pending || Boolean(sourceEntry?.pending) || screen.changingSlot !== null} reason={screen.changingSlot !== null ? '사진이나 영상을 바꾸는 중입니다' : null} onClick={() => void dialogs.back()} /><HeaderText aria-label="곡 제목" value={song.title} className="max-w-48 font-bold" containerProps={{ className: 'w-48' }} {...titles.title} />
    <HeaderText aria-label="가수" value={song.artist ?? ''} placeholder="가수 추가" maxLength={200} className="max-w-40 text-sm" containerProps={{ className: 'w-40' }} {...titles.artist} />
    <EditorStatus song={song} project={project} />
    {jobProgress}
    {sourceEntry && <Button size="small" disabled={sourceEntry.pending} onClick={sourceEntry.onOpen}><Icon name="upload" size={16} aria-hidden="true" />{sourceEntry.pending ? '음원을 넣는 중…' : '음원 넣기'}</Button>}
    {(onOpenMake || sourceless) && (firstMake
      ? <Button size="small" variant={sourceless ? 'secondary' : 'primary'} appearance={sourceless ? 'outlined' : 'filled'} disabled={makeDisabled} onClick={() => void dialogs.openAction('make')}>{makeLabel}</Button>
      : <RemakeMenu label={makeLabel} hasLyrics={song.has_lyrics} disabled={makeDisabled} onSelect={(target) => void dialogs.openAction('make', target)} />)}
    <div className="ml-auto flex items-center gap-2">
      {modeSwitch}
      <IconAction label="실행 취소" icon="undo" quiet keyshortcuts={EDITOR_KEYS.undo.keys} description={EDITOR_KEYS.undo.label} disabled={!edits.history.size.past || edits.pending} reason={edits.pending ? '저장하는 중입니다' : !edits.history.size.past ? '되돌릴 수정이 없습니다' : null} onClick={() => edits.step('undo')} />
      <IconAction label="다시 실행" icon="redo" quiet keyshortcuts={EDITOR_KEYS.redo.keys} description={EDITOR_KEYS.redo.label} disabled={!edits.history.size.future || edits.pending} reason={edits.pending ? '저장하는 중입니다' : !edits.history.size.future ? '다시 실행할 수정이 없습니다' : null} onClick={() => edits.step('redo')} />
      <IconAction label="초기화" icon="reset" danger filled disabled={!edits.dirty || edits.pending} reason={edits.pending ? '저장하는 중입니다' : !edits.dirty ? '되돌릴 수정이 없습니다' : null} description="저장 전 상태로 되돌립니다" onClick={dialogs.discard} />
      {(onOpenExport || sourceless) && <IconAction label="내보내기" icon="export" showLabel disabled={sourceless || guideSaving || screen.pending || titles.pending || (busy && song.job?.kind !== 'export') || Boolean(exportDisabledReason(song))} reason={sourceless ? '먼저 음원을 넣어 주세요.' : guideSaving || screen.pending || titles.pending ? '설정을 저장하는 중입니다.' : busy && song.job?.kind !== 'export' ? '작업이 끝난 뒤 내보낼 수 있습니다.' : exportDisabledReason(song)} onClick={() => void dialogs.openAction('export')} />}
      <IconAction label="저장" icon="save" primary showLabel keyshortcuts={EDITOR_KEYS.save.keys} disabled={saveBlocked !== null} reason={saveBlocked} description={EDITOR_KEYS.save.label} onClick={() => { if (onSaveProject) onSaveProject(); else void edits.save() }} />
      {inspector.drawerMode && <Button ref={inspector.settingsButtonRef} size="small" variant="secondary" appearance="outlined" aria-expanded={inspector.drawer} onClick={inspector.toggleDrawer}>설정</Button>}
    </div>
    </div>
    <div aria-label="편집기 상태" className="ui-scrollbar flex h-8 items-center gap-2 overflow-x-auto overflow-y-hidden whitespace-nowrap text-xs">
      {edits.error && <span role="alert" className="text-rose-700">{edits.error}</span>}{titles.error && <span role="alert" className="text-rose-700">{titles.error}</span>}{jobError && <span role="alert" className="text-rose-700">{jobError}</span>}
      {firstProblem && <div className="flex min-w-0 flex-1 items-center gap-1" role="status"><TruncatedText>{`문제 ${edits.problems.length}개 · ${problemBlockExists ? `${firstProblem.index + 1}번째 블록: ` : ''}${firstProblem.message}`}</TruncatedText>{problemBlockExists && <Button size="small" variant="secondary" appearance="outlined" onClick={() => onChoose(firstProblem.index)}>문제 블록으로 이동</Button>}</div>}
    </div>
  </header>
}
