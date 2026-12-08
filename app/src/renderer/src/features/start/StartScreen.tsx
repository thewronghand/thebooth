import { Button } from '@thewrong/ui'
import { FileAudio, FolderOpen, Settings } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import { AppIcon } from '@/components/AppIcon'
import { errorMessage, type Api, type RecentProject } from '@/lib/api'
import { useModels } from '@/lib/modelsContext'
import type { FolderSettingsState } from '@shared/writeAccess'
import { FolderSetup } from './FolderSettings'
import { LegacySongs } from './LegacySongs'
import { bridge } from '@/lib/bridge'
import { timeout } from '@/lib/scheduler'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'

export type FolderGate = 'loading' | 'setup' | false

export const FOLDER_SETTINGS_TIMEOUT_MS = 5_000

interface Props {
  api: Api
  busy: boolean
  onNew: () => void
  onOpenDialog: () => void
  onOpenPath: (path: string) => void
  onPrepare: () => void
  legacyDeferred: boolean
  onDeferLegacy: () => void
  onOpenSong: (id: string) => void
  onMigratingChange: (running: boolean) => void
  onFolderSetupChange?: (gate: FolderGate) => void
}

function gateOf(folders: FolderSettingsState | null | undefined): FolderGate {
  if (folders === undefined) return 'loading'
  return folders && (!folders.projectFolder || !folders.exportFolder) ? 'setup' : false
}

function folderOf(path: string): string {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return index > 0 ? path.slice(0, index) : path
}

function openedAt(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })
}

export function StartScreen({ api, busy, onNew, onOpenDialog, onOpenPath, onPrepare, legacyDeferred, onDeferLegacy, onOpenSong, onMigratingChange, onFolderSetupChange }: Props) {
  const [recent, setRecent] = useState<RecentProject[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const { models } = useModels()
  const [folders, setFoldersState] = useState<FolderSettingsState | null | undefined>(undefined)
  const notifyGate = useLatestRef(onFolderSetupChange)
  const lifetime = useRef<AbortSignal | null>(null)
  const setFolders = useCallback((value: FolderSettingsState | null) => {
    setFoldersState(value)
    if (lifetime.current && !lifetime.current.aborted) notifyGate.current?.(gateOf(value))
  }, [notifyGate])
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
        if (!signal.aborted) setFolders(value)
      } catch (reason) {
        console.error('[start] 폴더 설정 읽기 실패', reason)
        if (!signal.aborted) setFolders(null)
      } finally { stopDeadline() }
    })()
  }, [setFolders])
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
  const gate = gateOf(folders)
  if (folders === undefined) return <p className="p-8 text-sm text-slate-500" role="status">설정을 불러오는 중…</p>
  if (folders && gate === 'setup') return <div className="h-full overflow-y-auto"><div className="mx-auto max-w-xl px-8 py-10"><FolderSetup api={api} state={folders} onSaved={setFolders} /></div></div>
  return <div className="flex h-full">
    <aside className="flex w-56 shrink-0 flex-col gap-6 border-r border-slate-200 bg-slate-50 px-5 py-6" aria-label="시작하기">
      <div className="flex items-center gap-3">
        <AppIcon className="size-9 shrink-0" />
        <div className="min-w-0"><h1 className="font-bold">thebooth</h1><p className="text-xs text-slate-500">노래방 반주 만들기</p></div>
      </div>
      <div className="flex flex-col gap-2">
        <Button disabled={busy} onClick={onNew}>새로 만들기</Button>
        <Button variant="secondary" appearance="outlined" disabled={busy} onClick={onOpenDialog}>열기…</Button>
      </div>
      <p className="mt-auto text-xs leading-relaxed text-slate-500">음원 파일이나 .booth 파일을 이 창에 끌어다 놓아도 돼요.</p>
      <Button size="small" variant="secondary" appearance="outlined" onClick={onPrepare}><Settings size={14} aria-hidden="true" />환경 설정</Button>
    </aside>
    <section className="flex min-w-0 flex-1 flex-col" aria-label="최근 프로젝트">
      <header className="flex items-baseline justify-between border-b border-slate-200 px-6 py-4">
        <h2 className="font-semibold">최근 프로젝트</h2>
        {recent && recent.length > 0 && <span className="text-xs text-slate-500">{recent.length}개</span>}
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
        {models && !models.some((model) => model.id === 'htdemucs' && model.installed && model.supported) && <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">기본 분리 모델이 없습니다. <Button type="button" appearance="link" color="inherit" className="font-semibold" onClick={onPrepare}>환경 설정에서 받기</Button></div>}
        {error && <div role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{error} <Button type="button" appearance="link" color="inherit" onClick={() => void load()}>다시 불러오기</Button></div>}
        {!recent && !error && <p className="px-2 text-sm text-slate-500">최근 프로젝트를 불러오는 중…</p>}
        {recent && recent.length === 0 && <div className="flex flex-col items-center gap-2 px-6 py-16 text-center text-sm text-slate-500">
          <FolderOpen size={32} aria-hidden="true" className="text-slate-300" />
          <p>아직 연 프로젝트가 없습니다. 새로 만들기로 시작해 보세요.</p>
        </div>}
        {recent && recent.length > 0 && <ul className="space-y-0.5">
          {recent.map((item) => <li key={item.path} className="flex items-center gap-2 rounded-lg pr-2 hover:bg-slate-100">
            <button type="button" className={`flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-2 text-left disabled:cursor-default ${item.exists ? '' : 'opacity-50'}`} disabled={!item.exists || busy} title={item.path} onClick={() => onOpenPath(item.path)}>
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600"><FileAudio size={18} aria-hidden="true" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{item.title}{item.artist ? <span className="font-normal text-slate-500"> · {item.artist}</span> : null}</span>
                <span className="block truncate text-xs text-slate-500">{item.exists ? openedAt(item.opened_at) : '파일을 찾을 수 없습니다'} · {folderOf(item.path)}</span>
              </span>
            </button>
            {!item.exists && <Button size="small" variant="secondary" appearance="outlined" disabled={removing !== null} onClick={() => void remove(item.path)}>목록에서 빼기</Button>}
          </li>)}
        </ul>}
        <LegacySongs api={api} busy={busy} deferred={legacyDeferred} onDefer={onDeferLegacy} onOpenSong={onOpenSong} onMigratingChange={onMigratingChange} onMigrated={() => void load()} />
      </div>
    </section>
  </div>
}
