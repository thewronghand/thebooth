import { useRef, useState } from 'react'
import { PanelBoundary } from '@/features/errors/PanelBoundary'
import { Monitor, type MonitorSource } from '@/features/editor/Monitor'
import { SubtitleFontCache } from '@/features/editor/subtitleRenderer'
import { lastProxyFailed } from '@/features/editor/useAutoProxy'
import type { ExportSettings, Orientation, Song } from '@/lib/api'
import { exportScreen } from './exportScreen'
import { totalSemitones } from './songLogic'

export function previewScene(position: number, duration: number): number {
  return position > 0 ? position : duration > 0 ? duration / 3 : 0
}

interface Props {
  api: MonitorSource
  song: Song
  form: ExportSettings
  orientation: Orientation
  position: number
  onRetryProxy?: () => void
}

const SHAPES: Record<Orientation, string> = { landscape: 'aspect-video w-full', portrait: 'mx-auto aspect-[9/16] h-80' }

export function ExportPreview({ api, song, form, orientation, position, onRetryProxy }: Props) {
  const [fontCache] = useState(() => new SubtitleFontCache())
  const clock = useRef({ currentTime: position })
  const [first] = form.variants
  return <PanelBoundary message="미리보기를 표시하지 못했습니다.">
    <div className={`${SHAPES[orientation]} overflow-hidden rounded`} style={{ containerType: 'size' }}>
      <Monitor key={orientation} api={api} song={song} settings={exportScreen(song, form, orientation)} draft={[]} semitones={first ? totalSemitones(first) : 0} audio={clock} playing={false} position={position} reloadKey={null} proxyFailed={lastProxyFailed(song)} onRetryProxy={onRetryProxy} fontCache={fontCache} fill still />
    </div>
  </PanelBoundary>
}
