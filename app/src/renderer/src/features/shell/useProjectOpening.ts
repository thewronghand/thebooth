import { useRef, useState } from 'react'
import { reportFailure } from '@shared/reportFailure'
import { showNotice } from '@/components/notice'
import { useVideoWait } from '@/features/onboarding/useVideoWait'
import { defaultTitle } from '@/features/songs/songSetup'
import type { FolderGate } from '@/features/start/StartScreen'
import { useProjectOpen } from '@/features/start/useProjectOpen'
import { useLatestRef } from '@/hooks/useLatestRef'
import { errorMessage, type Api, type OpenProjectOptions } from '@/lib/api'
import { chooseProjectToOpen, syncMigrating } from '@/lib/projectFile'
import { ENGINE_NOT_READY, MIGRATING, MIGRATING_OPEN, openDialogFailure, RUNTIME_PENDING_OPEN, SETUP_FIRST, SETUP_QUEUED } from './notices'
import type { EditorSession } from './useEditorSession'
import type { EngineApi } from './useEngineApi'
import type { FolderGateState } from './useFolderGate'
import type { LeaveFlow } from './useLeaveFlow'
import { WaitingFiles } from './waitingFiles'

interface ProjectOpeningOptions {
  engine: EngineApi
  session: EditorSession
  gate: FolderGateState
  leave: LeaveFlow
  onOpened: () => void
}

export function useProjectOpening({ engine, session, gate, leave, onOpened }: ProjectOpeningOptions) {
  const [message, setMessage] = useState<string | null>(null)
  const [firstMakes] = useState(() => new Set<string>())
  const [waiting] = useState(() => new WaitingFiles())
  const [creating, setCreating] = useState(false)
  const createRequest = useRef(false)
  const [migrating, setMigrating] = useState(false)
  const migratingNow = useRef(false)
  const video = useVideoWait()
  const opener = useProjectOpen(engine.api, openEditor, { mustWait: video.mustWait, hold: holdProject })
  const busy = creating || opener.pending || leave.leaving || migrating
  const latest = useLatestRef({ drain, requestOpen })

  function busyNow(): boolean {
    return createRequest.current || opener.busy() || leave.asking() || migratingNow.current || !session.isReleased()
  }
  function clearError(): void { setMessage(null); opener.clearError() }
  function openEditor(id: string): void {
    video.cancel(); setMessage(null); session.open(id); onOpened()
    waiting.dropSource()
  }
  function holdProject(name: string, path: string, options: OpenProjectOptions): void {
    video.hold(name, (soundOnly) => { waiting.addProject(path, soundOnly ? { ...options, defer_video: false } : options); latest.current.drain() })
  }
  function openProject(path: string, target?: Api, options?: OpenProjectOptions): Promise<void> {
    video.cancel(); setMessage(null)
    return opener.open(path, target, options).finally(() => latest.current.drain())
  }
  async function create(sourcePath?: string, target: Api | null = engine.now(), soundOnly = false): Promise<void> {
    if (!target || createRequest.current || opener.busy()) return
    clearError()
    if (!sourcePath || soundOnly) video.cancel()
    else if (video.holdSource(sourcePath, (withoutVideo) => { waiting.keepSource(sourcePath, withoutVideo); latest.current.drain() })) return
    createRequest.current = true; setCreating(true)
    try {
      const song = sourcePath ? await target.addSong(sourcePath, defaultTitle(sourcePath)) : await target.createProject()
      if (sourcePath) firstMakes.add(song.id)
      openEditor(song.id)
    } catch (reason) { setMessage(errorMessage(reason, '새 프로젝트를 만들지 못했습니다.')) }
    finally { createRequest.current = false; setCreating(false); latest.current.drain() }
  }
  function requestOpen(path: string): void {
    const folders = gate.now()
    const target = engine.now()
    if (!target || (busy && busyNow()) || folders) {
      if (migratingNow.current) showNotice(MIGRATING_OPEN)
      else if (folders === 'setup' || folders === 'models') showNotice(SETUP_QUEUED[folders])
      else if (folders === 'loading' && target && !gate.songsShown() && !waiting.hasProject(path)) showNotice(RUNTIME_PENDING_OPEN)
      waiting.addProject(path)
      return
    }
    void leave.leaveThen(() => openProject(path, target))
  }
  function drain(): void {
    const target = engine.now()
    if (!target || busyNow() || gate.now()) return
    const project = waiting.nextProject()
    if (project !== undefined) {
      waiting.dropSource()
      void leave.leaveThen(() => openProject(project.path, target, project.options))
      return
    }
    if (session.currentId()) return
    const source = waiting.takeSource()
    if (source !== null) void create(source.path, target, source.soundOnly)
  }
  async function openDialog(): Promise<void> {
    if (!engine.api) { setMessage(ENGINE_NOT_READY); return }
    if (migratingNow.current) { showNotice(MIGRATING); return }
    const folders = gate.now()
    if (folders === 'setup' || folders === 'models') { showNotice(SETUP_FIRST[folders]); return }
    if (busy) return
    let path: string | null
    try { path = await chooseProjectToOpen() }
    catch (reason) { setMessage(openDialogFailure(reason)); return }
    if (path) latest.current.requestOpen(path)
  }
  function leaveEditor(): void {
    void leave.leaveThen(() => { clearError(); session.close() })
  }
  function changeMigrating(running: boolean): void {
    migratingNow.current = running; setMigrating(running)
    void syncMigrating(running).catch((reason: unknown) => reportFailure('[project] 옮기기 상태 알리기 실패', reason))
    if (!running) latest.current.drain()
  }
  function changeFolderGate(next: FolderGate): void {
    if (gate.report(next).setupStarted) waiting.announceSetup()
    if (next === 'models') waiting.announceModels()
    latest.current.drain()
  }
  return {
    busy, firstMakes, videoWait: video.panel, error: message ?? opener.error, dialogs: opener.dialogs, migrating: () => migratingNow.current,
    showError: setMessage, clearError, openEditor, openProject, requestOpen, openDialog, create, leaveEditor, drain,
    keepSource: (path: string) => waiting.keepSource(path), changeMigrating, changeFolderGate
  }
}
export type ProjectOpening = ReturnType<typeof useProjectOpening>
