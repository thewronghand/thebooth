import { useCallback, useRef, useState } from 'react'
import { useConfirm } from '@/components/useConfirm'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { errorMessage, type Api, type SongSummary } from '@/lib/api'
import { checkFolder, writeHelpFromError, writeHelpFromFailure, type WriteHelp } from '@/lib/folderCheck'
import { addRecentProject, chooseFolder, defaultProjectFolder, prepareProjectFolder, trashSongFolder } from '@/lib/projectFile'
import { reportFailure } from '@shared/reportFailure'

interface Options {
  api: Api
  busy: boolean
  onMigratingChange: (running: boolean) => void
  onMigrated: () => void
}

interface MigrationProgress { done: number; total: number; title: string }
interface MigrationFailure { id: string; title: string; message: string }
interface MigrationResult { moved: number; failures: MigrationFailure[]; stopped: boolean }

export function useLegacySongs({ api, busy, onMigratingChange, onMigrated }: Options) {
  const [songs, setSongs] = useState<SongSummary[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [folder, setFolder] = useState<string | null>(null)
  const [folderUnknown, setFolderUnknown] = useState(false)
  const [progress, setProgress] = useState<MigrationProgress | null>(null)
  const [result, setResult] = useState<MigrationResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [writeHelp, setWriteHelp] = useState<WriteHelp | null>(null)
  const [checking, setChecking] = useState(false)
  const running = useRef(false)
  const [removingId, setRemovingId] = useState<string | null>(null)
  const removing = useRef(false)
  const { confirm, dialog } = useConfirm()
  const load = useCallback((active: () => boolean = () => true) => api.legacySongs().then((items) => {
    if (active()) { setSongs(items); setLoadError(null) }
  }).catch((reason: unknown) => { if (active()) setLoadError(errorMessage(reason, '이전 버전의 곡을 불러오지 못했습니다.')) }), [api])
  useAbortableEffect((signal) => { void load(() => !signal.aborted) }, [load])
  useAbortableEffect((signal) => {
    void (async () => {
      try {
        const value = await defaultProjectFolder()
        if (!signal.aborted) setFolder((current) => current ?? value)
      } catch { if (!signal.aborted) setFolderUnknown(true) }
    })()
  }, [])
  const locked = busy || progress !== null || removingId !== null || checking

  async function changeFolder(): Promise<void> {
    if (running.current || removing.current || checking) return
    let path: string | null
    try { path = await chooseFolder() }
    catch { setError('폴더 선택 창을 띄우지 못했습니다. 다시 시도해 주세요.'); return }
    if (!path) return
    setChecking(true)
    try {
      const failure = await checkFolder(api, path)
      setWriteHelp(failure)
      if (!failure) { setFolder(path); setFolderUnknown(false); setError(null) }
    } finally { setChecking(false) }
  }

  async function migrate(targets: readonly SongSummary[]): Promise<void> {
    if (running.current || removing.current || busy || !folder || targets.length === 0) return
    running.current = true
    onMigratingChange(true)
    setResult(null); setError(null); setNotice(null); setWriteHelp(null)
    setProgress({ done: 0, total: targets.length, title: targets[0].title })
    try {
      let directory: string
      try {
        const prepared = await prepareProjectFolder(folder)
        if (!prepared.ok) {
          setWriteHelp(await writeHelpFromFailure(prepared))
          return
        }
        directory = prepared.path
      } catch { setError('저장 위치를 준비하지 못했습니다. 위치를 확인하거나 바꿔 주세요.'); return }
      const failures: MigrationFailure[] = []
      let moved = 0
      let stopped = false
      for (const [index, song] of targets.entries()) {
        setProgress({ done: index, total: targets.length, title: song.title })
        try {
          const { path } = await api.migrateSong(song.id, directory)
          moved += 1
          void addRecentProject(path).catch((reason: unknown) => reportFailure('[legacy] 최근 항목 등록 실패', reason))
        } catch (reason) {
          const blocked = await writeHelpFromError(reason)
          if (blocked) { setWriteHelp(blocked); stopped = true; break }
          failures.push({ id: song.id, title: song.title, message: errorMessage(reason, '옮기지 못했습니다.') })
        }
      }
      setResult({ moved, failures, stopped })
      await load()
      onMigrated()
    } finally {
      running.current = false
      setProgress(null)
      onMigratingChange(false)
    }
  }

  async function remove(song: SongSummary): Promise<void> {
    if (removing.current || running.current || busy) return
    removing.current = true; setRemovingId(song.id)
    try {
      if (!await confirm({ title: '곡 삭제', message: '이 곡을 삭제할까요? 되살리려면 휴지통에서 꺼내야 합니다.', action: '삭제' })) return
      setError(null); setNotice(null)
      await api.deleteSong(song.id)
      try { await trashSongFolder(song.id) }
      catch { setNotice('곡은 목록에서 빠졌지만 휴지통에 보내지 못했습니다.') }
      await load()
    } catch (reason) { setError(errorMessage(reason, '곡을 삭제하지 못했습니다.')) }
    finally { removing.current = false; setRemovingId(null) }
  }

  return { songs, loadError, folder, folderUnknown, progress, result, error, notice, writeHelp, locked, dialog, load, changeFolder, migrate, remove }
}
