import { SegmentedControl } from '@thewrong/ui'
import { InfoTip } from '@/components/InfoTip'
import { LockTip } from '@/components/LockTip'
import type { ExportSettings, Orientation, Song } from '@/lib/api'
import { ExportPreview } from './ExportPreview'
import { HEADING, PANEL, PANEL_HEADER } from './exportSection'
import { videoSummary } from './exportScreen'
import { hasAlignedLyrics, showsScreen } from './songLogic'
import type { MonitorSource } from '@/features/editor/Monitor'

const ORIENTATIONS = [{ value: 'landscape', label: '가로' }, { value: 'portrait', label: '세로' }] as const

interface Props {
  song: Song
  form: ExportSettings
  orientation: Orientation
  onOrientation?: (orientation: Orientation) => void
  preview: { api: MonitorSource; position: number; onRetryProxy?: () => void } | null
}

export function ExportScreenPanel({ song, form, orientation, onOrientation, preview }: Props) {
  const shown = showsScreen(form)
  const makesVideo = form.formats.includes('mp4')
  const { size, theme, details } = videoSummary(song, form, orientation)
  return <fieldset disabled={!shown} aria-label="화면" className={`${PANEL} space-y-3 disabled:opacity-50`}>
    <div className={PANEL_HEADER}>
      <h3 className={HEADING}>화면</h3>
      <LockTip reason={makesVideo ? null : '영상 (MP4)를 고르면 정할 수 있습니다.'}><SegmentedControl aria-label="영상 방향" className={shown && !makesVideo ? 'opacity-50' : undefined} disabled={!makesVideo} value={orientation} options={ORIENTATIONS} onValueChange={onOrientation} /></LockTip>
    </div>
    {preview ? <ExportPreview api={preview.api} song={song} form={form} orientation={orientation} position={preview.position} onRetryProxy={preview.onRetryProxy} /> : <div className="aspect-video w-full rounded bg-slate-200" />}
    <div className="flex flex-wrap items-center gap-2">
      <span>{size}</span><span aria-hidden="true" className="text-slate-400">|</span><span>테마 · {theme}</span>
      <InfoTip label="화면 설정" description={<ul className="list-disc space-y-0.5 pl-4 text-left">{details.map(({ label, value }) => <li key={label}><b>{label}</b> · {value}</li>)}</ul>} />
    </div>
    {shown && song.has_lyrics && !hasAlignedLyrics(song) && <p role="status" className="text-amber-700">가사 정렬이 끝나지 않아 가사 없이 내보냅니다.</p>}
  </fieldset>
}
