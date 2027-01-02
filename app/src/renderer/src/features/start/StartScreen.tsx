import { Button, Tooltip, UnstyledButton } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { ModalBoundary } from '@/features/errors/ModalBoundary'
import { FileAudio, FolderOpen, MessageSquare, QrCode, Smartphone } from '@/components/icons'
import { showNotice } from '@/components/notice'
import { WindowFit } from '@/components/WindowFit'
import { ModelSetup } from '@/features/onboarding/ModelSetup'
import { ONBOARDING_MODELS } from '@/features/onboarding/onboardingMemory'
import { onboardingQueue, useOnboarding } from '@/features/onboarding/onboardingQueue'
import { missingOnboardingModels } from '@/features/onboarding/pullPhase'
import { StartModelStatus } from '@/features/onboarding/StartModelStatus'
import { useSettledModels } from '@/features/onboarding/useSettledModels'
import { IconAction } from '@/features/songs/IconAction'
import { PhoneSendModal } from '@/features/songs/PhoneSendModal'
import { PRACTICE_FILE_LABEL } from '@/features/songs/songLogic'
import { errorMessage, type Api, type RecentProject } from '@/lib/api'
import { useModels } from '@/lib/modelsContext'
import type { FolderSettingsState } from '@shared/writeAccess'
import { FolderSetup } from './FolderSettings'
import { LegacySongs } from './LegacySongs'
import { PhoneAppModal } from './PhoneAppModal'
import { bridge } from '@/lib/bridge'
import { timeout } from '@/lib/scheduler'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { reportFailure } from '@shared/reportFailure'

export type FolderGate = 'loading' | 'setup' | 'models' | false

export const FOLDER_SETTINGS_TIMEOUT_MS = 5_000

const SIDE_ACTION = 'h-14 w-full justify-start rounded-none border-transparent px-5 disabled:border-transparent focus-visible:ring-inset focus-visible:ring-offset-0'

interface Props {
  api: Api
  busy: boolean
  onNew: () => void
  onOpenDialog: () => void
  onOpenPath: (path: string) => void
  onSettings: () => void
  onPrepare: () => void
  legacyDeferred: boolean
  onDeferLegacy: () => void
  onOpenSong: (id: string) => void
  onMigratingChange: (running: boolean) => void
  onFolderSetupChange?: (gate: FolderGate) => void
  videoWait?: ReactNode
}

function gateOf(folders: FolderSettingsState | null | undefined, modelsOpen: boolean): FolderGate {
  if (folders === undefined) return 'loading'
  if (folders && (!folders.projectFolder || !folders.exportFolder)) return 'setup'
  return modelsOpen && 'models'
}

function folderOf(path: string): string {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return index > 0 ? path.slice(0, index) : path
}

function openedAt(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })
}

export function StartScreen({ api, busy, onNew, onOpenDialog, onOpenPath, onSettings, onPrepare, legacyDeferred, onDeferLegacy, onOpenSong, onMigratingChange, onFolderSetupChange, videoWait }: Props) {
  const [recent, setRecent] = useState<RecentProject[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [sending, setSending] = useState<string | null>(null)
  const [sharingApp, setSharingApp] = useState(false)
  const { models } = useModels()
  const settledModels = useSettledModels()
  const { screenOpen } = useOnboarding()
  const [folders, setFoldersState] = useState<FolderSettingsState | null | undefined>(undefined)
  const notifyGate = useLatestRef(onFolderSetupChange)
  const lifetime = useRef<AbortSignal | null>(null)
  const setFolders = useCallback((value: FolderSettingsState | null) => {
    setFoldersState(value)
    if (lifetime.current && !lifetime.current.aborted) notifyGate.current?.(gateOf(value, onboardingQueue.getState().screenOpen))
  }, [notifyGate])
  async function finishFolders(value: FolderSettingsState): Promise<void> {
    const known = models ?? await settledModels()
    if (lifetime.current?.aborted) return
    if (gateOf(value, false) === false) onboardingQueue.begin(known ? missingOnboardingModels(known) : ONBOARDING_MODELS)
    setFolders(value)
  }
  const latestFinish = useLatestRef(finishFolders)
  function finishModels(): void {
    onboardingQueue.closeScreen()
    notifyGate.current?.(false)
  }
  useAbortableEffect((signal) => {
    lifetime.current = signal
    signal.addEventListener('abort', () => notifyGate.current?.('loading'))
  }, [notifyGate])
  useAbortableEffect((signal) => {
    let stopDeadline = () => {}
    const deadline = new Promise<never>((_resolve, reject) => {
      stopDeadline = timeout(() => reject(new Error('폴더 설정 읽기 시간 초과')), FOLDER_SETTINGS_TIMEOUT_MS, signal)
    })
    void (async () => {
      try {
        const value = await Promise.race([bridge().getFolderSettings(), deadline])
        if (signal.aborted) return
        if (onboardingQueue.getState().reserved && gateOf(value, false) === false) void latestFinish.current(value)
        else setFolders(value)
      } catch (reason) {
        reportFailure('[start] 폴더 설정 읽기 실패', reason)
        if (signal.aborted) return
        if (onboardingQueue.getState().reserved) onboardingQueue.begin(ONBOARDING_MODELS)
        setFolders(null)
      } finally { stopDeadline() }
    })()
  }, [setFolders, latestFinish])
  const load = useCallback((active: () => boolean = () => true) => api.recentProjects().then((items) => {
    if (active()) { setRecent(items); setError(null) }
  }).catch((reason: unknown) => { if (active()) setError(errorMessage(reason, '최근 프로젝트를 불러오지 못했습니다.')) }), [api])
  useAbortableEffect((signal) => { void load(() => !signal.aborted) }, [load])
  async function remove(path: string): Promise<void> {
    if (removing) return
    setRemoving(path)
    try { setRecent(await api.removeRecentProject(path)); setError(null) }
    catch (reason) { setError(errorMessage(reason, '목록에서 빼지 못했습니다.')) }
    finally { setRemoving(null) }
  }
  async function chooseToSend(): Promise<void> {
    try { setSending(await bridge().openFile({ title: '폰으로 보낼 연습 파일 선택', filters: [{ name: PRACTICE_FILE_LABEL, extensions: ['boothplay'] }] })) }
    catch { showNotice('연습 파일을 고르지 못했습니다. 다시 시도해 주세요.') }
  }
  const gate = gateOf(folders, screenOpen)
  if (folders === undefined) return <p className="p-8 text-sm text-slate-500" role="status">설정을 불러오는 중…</p>
  if (folders && gate === 'setup') return <div className="ui-scrollbar h-full overflow-y-auto"><WindowFit layout="folders"><FolderSetup api={api} state={folders} onSaving={() => onboardingQueue.reserve()} onSaved={finishFolders} /></WindowFit></div>
  if (gate === 'models') return <div className="ui-scrollbar h-full overflow-y-auto"><WindowFit layout="folders"><ModelSetup onStart={finishModels} /></WindowFit></div>
  return <div className="flex h-full">
    <aside className="flex w-56 shrink-0 flex-col border-r border-slate-200 bg-slate-50" aria-label="시작하기">
      <div className="stage flex items-center gap-1.5 bg-brand-600 py-5 pr-3 pl-5 text-white">
        <Icon name="mic" size={22} aria-hidden="true" className="shrink-0" />
        <h1 className="min-w-0 flex-1 text-lg font-bold">thebooth</h1>
        <IconAction label="환경 설정" icon="settings" compact inverse onClick={onSettings} />
      </div>
      <Button size="large" variant="secondary" appearance="outlined" className={SIDE_ACTION} disabled={busy} onClick={onNew}><Icon name="plus" size={18} aria-hidden="true" />새로 만들기</Button>
      <Button size="large" variant="secondary" appearance="outlined" className={SIDE_ACTION} disabled={busy} onClick={onOpenDialog}><FolderOpen size={18} aria-hidden="true" />열기…</Button>
      <Button size="large" variant="secondary" appearance="outlined" className={SIDE_ACTION} onClick={() => void chooseToSend()}><QrCode size={18} aria-hidden="true" />폰으로 보내기…</Button>
      <Button size="large" variant="secondary" appearance="outlined" className={SIDE_ACTION} onClick={() => setSharingApp(true)}><Smartphone size={18} aria-hidden="true" />폰 앱 받기</Button>
      <Tooltip content="브라우저에서 구글 폼을 엽니다. 폼을 열 때 앱과 OS 버전, CPU 종류, 실행 환경이 구글로 전달되어 미리 채워집니다."><Button size="large" variant="secondary" appearance="outlined" className={SIDE_ACTION} onClick={() => void bridge().openFeedback(false)}><MessageSquare size={18} aria-hidden="true" />의견 보내기…</Button></Tooltip>
    </aside>
    <section className="flex min-w-0 flex-1 flex-col" aria-label="최근 프로젝트">
      <header className="flex items-baseline justify-between pt-6 pr-14 pb-3 pl-6">
        <h2 className="font-semibold">최근 프로젝트</h2>
        {recent && recent.length > 0 && <span className="text-xs text-slate-500">{recent.length}개</span>}
      </header>
      <div className="ui-scrollbar min-h-0 flex-1 overflow-y-auto">
        <div className="space-y-4 px-4 pb-3 empty:hidden">
          <StartModelStatus onPrepare={onPrepare} videoWait={videoWait} />
          {error && <div role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{error} <Button type="button" appearance="link" color="inherit" onClick={() => void load()}>다시 불러오기</Button></div>}
        </div>
        {!recent && !error && <p className="px-6 text-sm text-slate-500">최근 프로젝트를 불러오는 중…</p>}
        {recent && recent.length === 0 && <div className="flex flex-col items-center gap-2 px-6 py-16 text-center text-sm text-slate-500">
          <FolderOpen size={32} aria-hidden="true" className="text-slate-300" />
          <p>아직 연 프로젝트가 없습니다.</p>
        </div>}
        {recent && recent.length > 0 && <ul>
          {recent.map((item) => <li key={item.path} className="relative grid grid-cols-1 items-center">
            <Tooltip content={<span className="[overflow-wrap:anywhere]">{item.path}</span>} delayMs={500}><UnstyledButton focusRing="inset" className={`flex min-w-0 flex-1 items-center gap-3 py-3 pr-14 pl-6 text-left text-sm enabled:hover:bg-brand-50 focus-visible:bg-brand-50 disabled:cursor-default ${item.exists ? '' : 'opacity-50'}`} disabled={!item.exists || busy} onClick={() => onOpenPath(item.path)}>
              <FileAudio size={16} aria-hidden="true" className="shrink-0 text-brand-600" />
              <span className="min-w-0 flex-[3] basis-0 truncate font-semibold">{item.title}{item.artist ? <span className="font-normal text-slate-500"> · {item.artist}</span> : null}</span>
              <span className="min-w-0 flex-[2] basis-0 truncate text-xs text-slate-500">{folderOf(item.path)}</span>
              <span className="w-36 rpg:w-48 shrink-0 text-right text-xs whitespace-nowrap text-slate-500 tabular-nums">{item.exists ? openedAt(item.opened_at) : '파일을 찾을 수 없습니다'}</span>
            </UnstyledButton></Tooltip>
            {!item.exists && <span className="absolute right-4"><IconAction label="목록에서 빼기" icon="close" compact disabled={removing !== null} onClick={() => void remove(item.path)} /></span>}
          </li>)}
        </ul>}
        <div className="space-y-4 px-4 py-3">
          <LegacySongs api={api} busy={busy} deferred={legacyDeferred} onDefer={onDeferLegacy} onOpenSong={onOpenSong} onMigratingChange={onMigratingChange} onMigrated={() => void load()} />
        </div>
      </div>
    </section>
    <ModalBoundary open={sending !== null} onClose={() => setSending(null)}><PhoneSendModal path={sending} onClose={() => setSending(null)} /></ModalBoundary>
    <ModalBoundary open={sharingApp} onClose={() => setSharingApp(false)}><PhoneAppModal isOpen={sharingApp} onClose={() => setSharingApp(false)} /></ModalBoundary>
  </div>
}
