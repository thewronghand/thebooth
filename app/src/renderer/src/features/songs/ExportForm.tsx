import { useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react'
import { createPortal } from 'react-dom'
import { ReasonButton } from '@/components/ReasonButton'
import { currentLook, subscribeLook } from '@/features/theme/theme'
import { visualizerStyle } from '@/features/theme/visualizerStyle'
import type { Api, ExportRequest, ExportSettings, Model, Orientation, Song } from '@/lib/api'
import type { WriteHelp } from '@/lib/folderCheck'
import { ExportDestination } from './ExportDestination'
import { ExportFormats } from './ExportFormats'
import { ExportScreenPanel } from './ExportScreenPanel'
import { ExportSoundPanel } from './ExportSoundPanel'
import { exportProblem, exportRequest, hasAlignedLyrics, hasNotes, screenProblem } from './songLogic'
import { useExportEstimate } from './useExportEstimate'
import { useGuidePreview } from './useGuidePreview'

interface Props {
  song: Song
  models: Model[] | null
  busy: boolean
  exportBlocked?: boolean
  onPrepare: () => void
  onExport: (form: ExportRequest) => void
  value: ExportSettings
  onChange: Dispatch<SetStateAction<ExportSettings>>
  orientation?: Orientation
  onOrientation?: (orientation: Orientation) => void
  actionsTarget?: HTMLElement | null
  checkFolder?: (path: string) => Promise<WriteHelp | null>
  api?: Api
  previewStart?: number
  scene?: number
  onRetryProxy?: () => void
  onBeforePreview?: () => void
}

function playableForm(song: Song, form: ExportSettings): ExportSettings {
  const background = !song.source?.video && form.background === 'source' ? null : form.background
  return { ...form, background, lyrics: hasAlignedLyrics(song) }
}

export function ExportForm({ song, models, busy, exportBlocked = false, onPrepare, onExport, value, onChange: setForm, orientation: chosenOrientation = 'landscape', onOrientation, actionsTarget, checkFolder, api, previewStart = 0, scene = 0, onRetryProxy, onBeforePreview }: Props) {
  useSyncExternalStore(subscribeLook, currentLook, currentLook)
  const [error, setError] = useState<string | null>(null)
  const guide = useGuidePreview(api, song.id, previewStart, value, () => onBeforePreview?.())
  const form = playableForm(song, value)
  const problem = exportProblem(song, form, models)
  const videoProblem = screenProblem(song, models, 'mp4', form.lyrics === true)
  const made = song.status.separation === 'ready'
  const orientation = form.formats.includes('mp4') ? chosenOrientation : 'landscape'
  const blocked = busy || exportBlocked || Boolean(problem)
  const request = () => exportRequest(form, visualizerStyle(form.screen_theme ?? undefined), orientation)
  const estimate = useExportEstimate(api, song.id, blocked ? null : request(), song.preview_video)
  const actions = <div className="flex items-center gap-4">
    <span role="status" className="text-sm text-slate-600">{estimate}</span>
    <ReasonButton type="button" disabled={blocked} reason={problem} onClick={() => { guide.stop(); onExport(request()) }}>내보내기</ReasonButton>
  </div>
  return <section className="space-y-5">
    <fieldset disabled={busy || !made} className="space-y-5 disabled:opacity-60">
      <ExportDestination songTitle={song.title} form={form} orientation={orientation} setForm={setForm} onError={setError} checkFolder={checkFolder} />
      <ExportFormats form={form} setForm={setForm} videoProblem={videoProblem} practiceProblem={screenProblem(song, models, 'boothplay', form.lyrics === true)} onPrepare={onPrepare} onPreviewChange={guide.stop} />
      <div className="grid gap-6 lg:grid-cols-2">
        <ExportScreenPanel song={song} form={form} orientation={orientation} onOrientation={onOrientation} preview={api && !videoProblem ? { api, position: scene, onRetryProxy } : null} />
        <ExportSoundPanel form={form} setForm={setForm} onError={setError} guideReady={hasNotes(song)} preview={api ? guide : null} />
      </div>
    </fieldset>
    {error && <p className="text-sm text-rose-700" role="alert">{error}</p>}
    {actionsTarget ? createPortal(actions, actionsTarget) : actions}
  </section>
}
