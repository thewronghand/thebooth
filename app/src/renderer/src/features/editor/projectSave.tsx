import { useRef, useState } from 'react'
import { showNotice } from '@/components/notice'
import { useLatestRef } from '@/hooks/useLatestRef'
import { errorMessage, type Api, type Song } from '@/lib/api'
import { holdEngine } from '@/lib/engineWrites'
import { checkFolder, writeHelpFromError, writeHelpText } from '@/lib/folderCheck'
import { startHolds } from './startHolds'
import { addRecentProject, chooseProjectSavePath, defaultProjectName } from '@/lib/projectFile'
import { reportFailure } from '@shared/reportFailure'

export interface ProjectStatus { path: string | null; title: string; dirty: boolean }

export interface ProjectSaveOptions {
  as?: boolean
  prepare?: () => Promise<string[]>
}

export interface ProjectHandle {
  status: () => ProjectStatus | null
  saving: () => boolean
  save: (options?: ProjectSaveOptions) => Promise<boolean>
}
export type RegisterProject = (handle: ProjectHandle) => () => void

export function projectStatus(song: Song): ProjectStatus {
  const state = song.project_state
  const path = state?.path ?? null
  const empty = path === null && !song.source
  return { path, title: song.title, dirty: Boolean(state?.dirty) && !empty }
}

export function projectFileName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
}

export function projectFolderOf(path: string): string {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (index < 0) return ''
  const folder = path.slice(0, index)
  if (index === 0 || /^[A-Za-z]:$/.test(folder)) return path.slice(0, index + 1)
  return folder
}

function logRecentFailure(reason: unknown): void { reportFailure('[project] 최근 항목 등록 실패', reason) }

export function useProjectSave(api: Api, song: Song | null, setSong: (song: Song) => void, current?: () => Song | null): ProjectHandle {
  const latest = useLatestRef({ api, song: current ?? (() => song), setSong })
  const saving = useRef(false)
  const [handle] = useState<ProjectHandle>(() => ({
    status: () => { const value = latest.current.song(); return value ? projectStatus(value) : null },
    saving: () => saving.current,
    async save({ as = false, prepare }: ProjectSaveOptions = {}): Promise<boolean> {
      const current = latest.current.song()
      if (!current || saving.current) return false
      saving.current = true
      const release = holdEngine()
      const allowStart = startHolds.hold()
      try {
        let path = as ? null : projectStatus(current).path
        if (!path) {
          path = await chooseProjectSavePath(defaultProjectName(current.title, current.artist))
          if (!path) return false
          const failure = await checkFolder(latest.current.api, projectFolderOf(path))
          if (failure) { showNotice(writeHelpText(failure), 'danger'); return false }
        }
        const notes = prepare ? await prepare() : []
        const saved = await latest.current.api.saveProject(current.id, path)
        latest.current.setSong(saved)
        void addRecentProject(path).catch(logRecentFailure)
        if (notes.length > 0) showNotice(notes.join(' '))
        return true
      } catch (reason) {
        const blocked = await writeHelpFromError(reason)
        showNotice(blocked ? writeHelpText(blocked) : errorMessage(reason, '프로젝트를 저장하지 못했습니다.'), 'danger')
        return false
      } finally { saving.current = false; release(); allowStart() }
    }
  }))
  return handle
}
