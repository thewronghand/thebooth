import { Button } from '@thewrong/ui'
import { useCallback, useRef, useState } from 'react'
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
  if (folders === undefined) return <p className="mt-2 text-sm text-slate-500" role="status">설정을 불러오는 중…</p>
  if (folders && gate === 'setup') return <FolderSetup api={api} state={folders} onSaved={setFolders} />
  return <section className="mt-2 space-y-8">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><h2 className="text-2xl font-bold">시작하기</h2><p className="mt-2 text-sm text-slate-600">프로젝트를 새로 만들거나 열어 주세요. 음원 파일이나 .booth 파일을 창에 끌어다 놓아도 됩니다.</p></div>
      <div className="flex shrink-0 gap-2">
        <Button disabled={busy} onClick={onNew}>새로 만들기</Button>
        <Button variant="secondary" appearance="outlined" disabled={busy} onClick={onOpenDialog}>열기…</Button>
      </div>
    </div>
    {models && !models.some((model) => model.id === 'htdemucs' && model.installed && model.supported) && <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">기본 분리 모델이 없습니다. <Button type="button" appearance="link" color="inherit" className="font-semibold" onClick={onPrepare}>환경 설정에서 받기</Button></div>}
    <div className="space-y-3">
      <h3 className="text-sm font-semibold text-slate-700">최근 프로젝트</h3>
      {error && <div role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{error} <Button type="button" appearance="link" color="inherit" onClick={() => void load()}>다시 불러오기</Button></div>}
      {!recent && !error && <p className="text-sm text-slate-500">최근 프로젝트를 불러오는 중…</p>}
      {recent && recent.length === 0 && <p className="text-sm text-slate-500">아직 연 프로젝트가 없습니다. 새로 만들기로 시작해 보세요.</p>}
      {recent && recent.length > 0 && <ul className="divide-y divide-slate-100 border-y border-slate-100" aria-label="최근 프로젝트">
        {recent.map((item) => <li key={item.path} className="flex items-center gap-3 py-3">
          <button type="button" className={`min-w-0 flex-1 text-left disabled:cursor-default ${item.exists ? '' : 'opacity-50'}`} disabled={!item.exists || busy} title={item.path} onClick={() => onOpenPath(item.path)}>
            <span className="block truncate font-semibold">{item.title}{item.artist ? <span className="font-normal text-slate-500"> · {item.artist}</span> : null}</span>
            <span className="block truncate text-xs text-slate-500">{item.exists ? openedAt(item.opened_at) : '파일을 찾을 수 없습니다'} · {folderOf(item.path)}</span>
          </button>
          {!item.exists && <Button size="small" variant="secondary" appearance="outlined" disabled={removing !== null} onClick={() => void remove(item.path)}>목록에서 빼기</Button>}
        </li>)}
      </ul>}
    </div>
    <LegacySongs api={api} busy={busy} deferred={legacyDeferred} onDefer={onDeferLegacy} onOpenSong={onOpenSong} onMigratingChange={onMigratingChange} onMigrated={() => void load()} />
  </section>
}
