import { Button } from '@thewrong/ui'
import { useCallback, useRef, useState } from 'react'
import { errorMessage, type Api, type RecentProject } from '@/lib/api'
import { useModels } from '@/lib/modelsContext'
import type { FolderSettingsState } from '@shared/writeAccess'
import { FolderSetup } from './FolderSettings'
import { LegacySongs } from './LegacySongs'
import { bridge } from '@/lib/bridge'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'

/** 시작 화면의 폴더 단계. loading: 폴더 설정을 읽는 중(판정 전), setup: 폴더 정하기(FolderSetup) 표시, false: 막지 않음. */
export type FolderGate = 'loading' | 'setup' | false

/** 폴더 설정 읽기 시간 제한(ms). 넘기면 읽지 못한 것(null)처럼 막지 않는다 — 판정 중 막힘이 끝나지 않는 일이 없게. */
export const FOLDER_SETTINGS_TIMEOUT_MS = 5_000

interface Props {
  api: Api
  /** 새로 만들기·열기 요청이 진행 중이면 버튼을 막는다. */
  busy: boolean
  onNew: () => void
  onOpenDialog: () => void
  onOpenPath: (path: string) => void
  onPrepare: () => void
  /** 이전 곡 안내에서 "나중에"를 골랐는지(이번 실행 동안 App이 기억). */
  legacyDeferred: boolean
  onDeferLegacy: () => void
  /** 이전 곡을 편집기로 바로 연다. */
  onOpenSong: (id: string) => void
  /** 이전 곡 옮기기 시작·끝(App이 그동안 떠나기를 막는다). */
  onMigratingChange: (running: boolean) => void
  /** 폴더 단계가 바뀔 때 알린다(FolderGate). 사라질 때는 'loading'(다시 마운트되면 다시 읽으므로 판정 전). */
  onFolderSetupChange?: (gate: FolderGate) => void
}

// 설정을 읽는 중(판정 전)은 'loading'이다 — 첫 실행을 .booth 더블클릭으로 하면 보관된 열기 요청이
// 판정 전에 풀려 폴더 정하기를 건너뛰고 열리지 않게. 읽지 못했으면(null·시간 초과) 막지 않는다.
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

/**
 * 앱을 켜면 보이는 화면: 최근 프로젝트, 새로 만들기·열기, 이전 버전 곡 옮기기. 환경 설정 진입은 App 헤더의 톱니바퀴(모달)다.
 * 프로젝트·내보내기 폴더를 아직 정하지 않았으면(첫 실행·기존 사용자 한 번) 먼저 폴더 정하기 단계(FolderSetup)를 보인다.
 * 폴더 설정을 읽지 못하면 막지 않고 시작 화면을 보인다.
 */
export function StartScreen({ api, busy, onNew, onOpenDialog, onOpenPath, onPrepare, legacyDeferred, onDeferLegacy, onOpenSong, onMigratingChange, onFolderSetupChange }: Props) {
  const [recent, setRecent] = useState<RecentProject[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const { models } = useModels()
  // undefined: 읽는 중, null: 읽지 못함(막지 않는다)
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
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('폴더 설정 읽기 시간 초과')), FOLDER_SETTINGS_TIMEOUT_MS)
    })
    signal.addEventListener('abort', () => clearTimeout(timer))
    void (async () => {
      try {
        const value = await Promise.race([bridge().getFolderSettings(), timeout])
        if (!signal.aborted) setFolders(value)
      } catch (reason) {
        console.error('[start] 폴더 설정 읽기 실패', reason)
        if (!signal.aborted) setFolders(null)
      } finally { clearTimeout(timer) }
    })()
  }, [setFolders])
  /** 최근 목록을 불러온다. active가 false가 되면(화면이 사라지면) 응답을 버린다. 마운트와 "다시 불러오기"가 같이 쓴다. */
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
          {/* 없는 파일은 제목 쪽만 흐리게 하고 "목록에서 빼기"는 그대로 또렷하게 둔다 */}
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
