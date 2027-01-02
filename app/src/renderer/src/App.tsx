import { Button } from '@thewrong/ui'
import { useState } from 'react'
import { AppIcon } from '@/components/AppIcon'
import { showNotice } from '@/components/notice'
import { WindowFit } from '@/components/WindowFit'
import { EditorContainer } from '@/features/editor/EditorContainer'
import { ModalBoundary } from '@/features/errors/ModalBoundary'
import { appScreen, appView, canRebuildRuntime, windowLayoutOf } from '@/features/prepare/appView'
import { EngineStatus } from '@/features/prepare/EngineStatus'
import { RuntimePanel } from '@/features/prepare/RuntimePanel'
import { SettingsModal, type SettingsTab } from '@/features/prepare/SettingsModal'
import { MIGRATING, SETUP_FIRST } from '@/features/shell/notices'
import { useEditorSession } from '@/features/shell/useEditorSession'
import { useEngineApi } from '@/features/shell/useEngineApi'
import { useFileDrop } from '@/features/shell/useFileDrop'
import { useFolderGate } from '@/features/shell/useFolderGate'
import { useLeaveFlow } from '@/features/shell/useLeaveFlow'
import { useMenuCommands } from '@/features/shell/useMenuCommands'
import { useProjectOpening } from '@/features/shell/useProjectOpening'
import { useWindowState } from '@/features/shell/useWindowState'
import { IconAction } from '@/features/songs/IconAction'
import { StartScreen } from '@/features/start/StartScreen'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { syncWindowLayout } from '@/lib/projectFile'
import { useRuntime } from '@/lib/runtimeContext'
import { useSidecar } from '@/lib/sidecarContext'
import { attachBottomDock } from '@/lib/viewHeight'
import { reportFailure } from '@shared/reportFailure'

const dock = (node: HTMLDivElement | null) => node ? attachBottomDock(node) : undefined

export default function App() {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general')
  const [legacyDeferred, setLegacyDeferred] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const sidecar = useSidecar()
  const runtime = useRuntime()
  const view = appView(runtime)
  if (settingsOpen && runtime.status !== 'ready') setSettingsOpen(false)
  const engine = useEngineApi(sidecar, openWaiting)
  const session = useEditorSession(openWaiting)
  const gate = useFolderGate(engine, session, view.showSongs)
  const leave = useLeaveFlow({ session, settings: { open: settingsOpen, setOpen: setSettingsOpen }, onSettled: openWaiting })
  const opening = useProjectOpening({ engine, session, gate, leave, onOpened: closeSettings })
  const { api, lastApi } = engine
  const { error } = opening
  const drop = useFileDrop(opening, gate, view.showSongs && !settingsOpen && !session.songId && api !== null)
  useWindowState(session)
  useMenuCommands({ engine, session, gate, leave, opening })

  function openWaiting(): void { opening.drain() }
  function closeSettings(): void { setSettingsOpen(false) }
  function showSettings(tab: SettingsTab): void {
    if (opening.migrating()) { showNotice(MIGRATING); return }
    const folders = gate.now()
    if (folders === 'setup' || folders === 'models') { showNotice(SETUP_FIRST[folders]); return }
    if (folders === 'loading') return
    opening.clearError(); setSettingsTab(tab); setSettingsOpen(true)
  }
  const showGeneral = () => showSettings('general')
  const showEnvironment = () => showSettings('environment')
  const settingsShown = settingsOpen && view.showSongs
  const editorVisible = view.showSongs && !settingsOpen && api !== null
  const screen = appScreen(runtime, sidecar, session.songId !== null)
  const layout = windowLayoutOf(screen, runtime, sidecar, { folderGate: gate.shown, foldersDecided: gate.decided, revealed, settingsOpen: settingsShown })
  if (layout !== 'splash' && !revealed) setRevealed(true)
  useApplyEffect(() => {
    void syncWindowLayout(layout).catch((reason: unknown) => reportFailure('[project] 창 배치 맞추기 실패', reason))
  }, [layout])
  const settingsModal = <ModalBoundary open={settingsShown} onClose={closeSettings}><SettingsModal key={engine.sessionKey} tab={settingsTab} onTabChange={setSettingsTab} open={settingsShown} onClose={closeSettings} runtime={runtime} sidecar={sidecar} projectOpen={session.songId !== null} /></ModalBoundary>
  const errorAlert = error && <p className="mt-6 rounded-xl bg-amber-50 p-4 text-sm text-amber-900" role="alert">{error}</p>
  if (screen === 'prepare') return <div className="ui-scrollbar h-(--view-height) overflow-y-auto bg-surface text-slate-900">
    {opening.dialogs}
    {leave.dialog}
    <WindowFit layout="setup">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-slate-200 bg-surface px-8 py-5">
        <AppIcon className="size-10 shrink-0" />
        <h1 className="min-w-0 flex-1 text-xl font-bold">thebooth</h1>
        {view.showSongs && <IconAction label="환경 설정" icon="settings" onClick={showGeneral} />}
      </header>
      <main className="px-8 py-6">
        {view.showRuntime && <><h2 className="text-lg font-bold">실행 환경 준비</h2><RuntimePanel state={runtime} /></>}
        {view.showEngine && <EngineStatus canRebuild={canRebuildRuntime(runtime, sidecar)} />}
        {settingsModal}
        {errorAlert}
      </main>
    </WindowFit>
  </div>
  if (screen === 'start' && api) return <main data-main-screen={layout === 'start' ? '' : undefined} className="h-(--view-height) bg-surface text-slate-900" onDragOver={(event) => event.preventDefault()} onDrop={drop}>
    {opening.dialogs}
    {leave.dialog}
    {settingsModal}
    {error && <p className="fixed inset-x-4 bottom-4 z-10 mx-auto max-w-lg rounded-xl bg-amber-50 p-4 text-sm text-amber-900 shadow-lg" role="alert">{error}</p>}
    <StartScreen api={api} busy={opening.busy} onNew={() => void opening.create()} onOpenDialog={() => void opening.openDialog()} onOpenPath={(path) => void opening.openProject(path)} onSettings={showGeneral} onPrepare={showEnvironment} legacyDeferred={legacyDeferred} onDeferLegacy={() => setLegacyDeferred(true)} onOpenSong={(id) => { if (!opening.busy) opening.openEditor(id) }} onMigratingChange={opening.changeMigrating} onFolderSetupChange={opening.changeFolderGate} videoWait={opening.videoWait} />
  </main>
  return <div data-main-screen="" className="min-h-(--view-height) bg-surface pb-(--dock-height) text-slate-900">
    {opening.dialogs}
    {leave.dialog}
    {opening.videoWait && <div ref={dock} className="fixed inset-x-0 bottom-0 z-45 bg-surface p-2 in-[:root:has([data-stage-full])]:hidden"><div className="mx-auto max-w-5xl">{opening.videoWait}</div></div>}
    <header><div className="mx-auto flex max-w-5xl items-start justify-between gap-8 px-8 pt-8">
      <div className="flex min-w-0 items-center gap-3">
        <AppIcon className="size-10 shrink-0" />
        <div className="min-w-0"><h1 className="text-xl font-bold">thebooth</h1><p className="break-all text-sm text-slate-500">난이제TJ가내가원하는노래를넣어주길기다리지않겠어왜냐면내길은내힘으로찾아가는거니까</p></div>
      </div>
      {view.showSongs && !gate.shown && <nav className="shrink-0" aria-label="화면 선택"><IconAction label="환경 설정" icon="settings" onClick={showGeneral} /></nav>}
    </div></header>
    <main className="mx-auto min-h-[calc(var(--view-height)-8rem)] max-w-5xl px-8 py-10" onDragOver={(event) => event.preventDefault()} onDrop={drop}>
      {view.showRuntime && <><h2 className="text-2xl font-bold">실행 환경 준비</h2><RuntimePanel state={runtime} /></>}
      {view.showEngine && <EngineStatus canRebuild={canRebuildRuntime(runtime, sidecar)} />}
      {settingsModal}
      {errorAlert}
      {lastApi && session.songId && <div hidden={!editorVisible}><EditorContainer key={session.editorKey} api={lastApi} id={session.songId} visible={editorVisible} firstMakes={opening.firstMakes} registerLeaveGuard={session.registerLeaveGuard} registerProject={session.registerProject} onSaveProject={() => void leave.saveProject(false)} onProjectStatus={session.changeStatus} onBack={opening.leaveEditor} onPrepare={showEnvironment} /></div>}
      {view.showSongs && !api && <div className="mt-8"><Button size="small" variant="secondary" appearance="outlined" onClick={showEnvironment}>환경 설정</Button></div>}
    </main>
  </div>
}
