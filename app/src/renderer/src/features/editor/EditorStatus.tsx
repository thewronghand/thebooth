import { Tooltip } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import type { ReactNode } from 'react'
import { AudioLines, Captions, Music } from '@/components/icons'
import type { Song, StageStatus } from '@/lib/api'
import { projectFileName, type ProjectStatus } from './projectSave'

type Mark = 'done' | 'todo' | 'warn'
const STEP_DETAIL: Record<StageStatus, string> = { none: '아직 안 함', ready: '완료', stale: '다시 필요' }
const STEP_MARK: Record<StageStatus, Mark> = { none: 'todo', ready: 'done', stale: 'warn' }

function StatusIcon({ icon, label, detail, path, mark }: { icon: ReactNode; label: string; detail: string; path?: string; mark: Mark }) {
  return <Tooltip content={<span className="flex flex-col gap-0.5"><span className="font-semibold">{label}</span><span>{detail}</span>{path && <span className="break-all opacity-70">{path}</span>}</span>}>
    <span role="img" tabIndex={0} aria-label={`${label}: ${detail}`} aria-description={path} data-mark={mark} className={`relative inline-flex size-6 items-center justify-center rounded outline-none focus-visible:ring-2 focus-visible:ring-brand-300 ${mark === 'todo' ? 'text-slate-300' : 'text-slate-600'}`}>
      {icon}
      {mark === 'done' && <span className="status-badge absolute -bottom-0.5 -right-0.5 flex size-3 items-center justify-center rounded-full bg-emerald-600 text-surface ring-2 ring-surface"><Icon name="check" size={8} strokeWidth={4} aria-hidden="true" /></span>}
      {mark === 'warn' && <span className="status-badge absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full bg-amber-500 ring-2 ring-surface" />}
    </span>
  </Tooltip>
}

function projectDetail(status: ProjectStatus): { detail: string; path?: string; mark: Mark } {
  const name = status.path ? projectFileName(status.path) : '저장 안 됨'
  const path = status.path ?? undefined
  if (status.dirty) return { detail: `${name} · 저장하지 않은 변경 있음`, path, mark: 'warn' }
  return { detail: name, path, mark: status.path ? 'done' : 'todo' }
}

export function EditorStatus({ song, project }: { song: Song; project?: ProjectStatus }) {
  return <div role="group" aria-label="작업 상태" className="flex items-center gap-1.5">
    {project && <StatusIcon icon={<Icon name="file-text" size={16} aria-hidden="true" />} label="프로젝트 파일" {...projectDetail(project)} />}
    <StatusIcon icon={<AudioLines size={16} aria-hidden="true" />} label="보컬 분리" detail={STEP_DETAIL[song.status.separation]} mark={STEP_MARK[song.status.separation]} />
    <StatusIcon icon={<Music size={16} aria-hidden="true" />} label="음표" detail={STEP_DETAIL[song.status.notes]} mark={STEP_MARK[song.status.notes]} />
    <StatusIcon icon={<Captions size={16} aria-hidden="true" />} label="가사 정렬" detail={STEP_DETAIL[song.status.alignment]} mark={STEP_MARK[song.status.alignment]} />
  </div>
}
