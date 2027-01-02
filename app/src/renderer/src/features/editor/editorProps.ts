import type { ReactNode } from 'react'
import type { FfmpegPull } from '@/features/onboarding/useModelPulls'
import type { OpenAlignmentHelp } from '@/features/songs/AlignmentHelp'
import type { AlignmentIssues, Api, Song } from '@/lib/api'
import type { RegisterLeaveGuard } from './leaveGuards'
import type { ProjectStatus } from './projectSave'
import type { AlignWait, MakeStarted } from './useAlignWait'

export interface TasteBridge { position: number; duration: number; pause: () => void }

export type RemakeTarget = 'sound' | 'lyrics'

export interface EditorProps {
  api: Api
  song: Song
  visible: boolean
  busy: boolean
  makeOpen?: boolean
  exportOpen?: boolean
  initialIndex: number | null
  reloadKey: string | null
  jobProgress: ReactNode
  jobError?: string | null
  alignmentFailure?: AlignmentIssues | null
  helpOpen?: boolean
  onAlignmentHelp?: OpenAlignmentHelp
  onBack: () => void
  onSaved: (song: Song) => void
  onChanged: () => void
  onMake: () => Promise<MakeStarted>
  alignWait?: AlignWait
  ffmpeg?: FfmpegPull
  onStartProxy?: () => Promise<boolean>
  onOpenMake?: (target?: RemakeTarget) => void
  onOpenExport?: () => void
  onSaveProject?: () => void
  focusLyricsToken?: number
  registerTasteBridge?: (bridge: TasteBridge) => () => void
  registerLeaveGuard?: RegisterLeaveGuard
  project?: ProjectStatus
  sourceEntry?: { pending: boolean; onOpen: () => void }
}
