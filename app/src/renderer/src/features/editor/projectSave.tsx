import { useRef, useState } from 'react'
import { showNotice } from '@/components/notice'
import { useLatestRef } from '@/hooks/useLatestRef'
import { errorMessage, type Api, type Song } from '@/lib/api'
import { checkFolder, writeHelpFromError, writeHelpText } from '@/lib/folderCheck'
import { addRecentProject, chooseProjectSavePath, defaultProjectName } from '@/lib/projectFile'

/** 편집기 프로젝트의 저장 상태. 창 제목·macOS 문서 편집 표시(ProjectWindowState)와 같은 모양이다. */
export interface ProjectStatus { path: string | null; title: string; dirty: boolean }

export interface ProjectSaveOptions {
  /** 다른 이름으로 저장(늘 위치를 묻는다). */
  as?: boolean
  /** 위치를 정한 뒤, 저장 요청 직전에 부른다. 반영 안 된 편집을 반영하고 반영하지 못한 것의 안내 문구를 돌려준다. */
  prepare?: () => Promise<string[]>
}

/** App이 메뉴 저장·떠나기 확인·창 닫기에서 쓰는 열린 프로젝트 손잡이. */
export interface ProjectHandle {
  status: () => ProjectStatus | null
  /** 저장 요청 중인지(중복 요청은 무시된다). */
  saving: () => boolean
  /** 저장했으면 true. 이미 저장 중·대화상자 취소·실패면 false(실패는 안내를 띄운다). */
  save: (options?: ProjectSaveOptions) => Promise<boolean>
}
export type RegisterProject = (handle: ProjectHandle) => () => void

/**
 * 곡 상세의 project_state로 저장 상태를 정한다.
 * - 저장한 적 없는 프로젝트는 백엔드가 dirty로 준다. 다만 음원도 없는 빈 새 프로젝트(path·source 모두 없음)는
 *   잃을 것이 없으므로 dirty가 아닌 것으로 본다(떠날 때 묻지 않고 창에 •도 없다).
 * - project_state가 없는 응답(이전 사이드카·테스트 데이터)은 상태를 모르므로 묻지 않는다.
 */
export function projectStatus(song: Song): ProjectStatus {
  const state = song.project_state
  const path = state?.path ?? null
  const empty = path === null && !song.source
  return { path, title: song.title, dirty: Boolean(state?.dirty) && !empty }
}

/** 경로의 파일 이름(폴더 구분자는 / 또는 \). */
export function projectFileName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
}

/** 경로의 폴더(폴더 구분자는 / 또는 \). 루트에 있으면 루트 자체(/, C:\)를, 구분자가 없으면 ''를 돌려준다 — 잘라 낸 ''·'C:'는 상대 경로라 쓰기 확인이 거부한다. */
export function projectFolderOf(path: string): string {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  // 구분자가 없으면(파일 이름만) 폴더를 알 수 없다 — 빈 문자열을 돌려 쓰기 확인이 거부하게 한다(저장 대화상자는 항상 절대 경로를 준다).
  if (index < 0) return ''
  const folder = path.slice(0, index)
  if (index === 0 || /^[A-Za-z]:$/.test(folder)) return path.slice(0, index + 1)
  return folder
}

/** 편집기 제목 옆 표시: 저장 안 된 변경이면 •, 그 옆에 파일 이름(저장한 적 없으면 "저장 안 됨"). */
export function ProjectFileLabel({ status }: { status: ProjectStatus }) {
  return <span className="flex min-w-0 items-center gap-1 text-xs text-slate-500" title={status.path ?? undefined}>
    {status.dirty && <><span className="font-bold text-indigo-600" aria-hidden="true" title="저장하지 않은 변경 있음">•</span><span className="sr-only">저장하지 않은 변경 있음</span></>}
    <span className="max-w-48 truncate">{status.path ? projectFileName(status.path) : '저장 안 됨'}</span>
  </span>
}

function logRecentFailure(reason: unknown): void { console.error('[project] 최근 항목 등록 실패', reason) }

/**
 * 열린 곡의 .booth 저장. 경로가 있으면 그 경로에, 없거나 다른 이름으로 저장이면 저장 대화상자로 위치를 고른다
 * (기본 이름 "<제목> - <가수>"). 저장 응답(곡 상세)으로 상태를 바꾸고 Dock·점프 목록 최근 항목에 등록한다.
 * 대화상자로 고른 폴더는 저장 전에 쓰기 확인(메인·사이드카)을 하고, 실패하면 저장하지 않고 안내한다.
 * 저장이 쓰기 차단(write_blocked)으로 실패해도 같은 안내를 띄운다(Windows는 허용할 실행 파일 이름 포함).
 * 손잡이는 한 번 만들어 계속 쓴다(최신 곡·api는 ref로 읽는다).
 */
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
      } finally { saving.current = false }
    }
  }))
  return handle
}
