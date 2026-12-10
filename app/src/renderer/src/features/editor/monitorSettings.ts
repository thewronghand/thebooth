import type { BoxTone, ExportSettings, Song, VideoBackground } from '@/lib/api'

export interface MonitorSettings {
  background: VideoBackground
  resolution: ExportSettings['resolution']
  box: boolean
  boxOpacity: number
  boxTone?: BoxTone
  ruby?: boolean
  titleCard?: { seconds: number } | null
  countdown?: { min_gap: number } | null
  pitchBars?: boolean
}

export function selectedBackground(choice: VideoBackground | null | undefined, video: boolean, image: boolean): VideoBackground {
  const selected = choice ?? (video ? 'source' : image ? 'image' : 'solid')
  if (selected === 'source' && !video) throw new Error('원본 영상이 없습니다.')
  if (selected === 'image' && !image) throw new Error('배경 이미지가 없습니다.')
  return selected
}

export function initialMonitorSettings(song: Song): MonitorSettings {
  const video = Boolean(song.source?.video); const image = Boolean(song.background)
  let background: VideoBackground
  try { background = selectedBackground(song.export_defaults?.background, video, image) }
  catch { background = selectedBackground(null, video, image) }
  return {
    background,
    resolution: song.export_defaults?.resolution ?? '1280x720',
    box: song.export_defaults?.box ?? (background !== 'solid'),
    boxOpacity: song.export_defaults?.box_opacity ?? 60,
    boxTone: song.export_defaults?.box_tone ?? 'dark',
    ruby: song.export_defaults?.ruby ?? false,
    titleCard: song.export_defaults?.title_card ?? null,
    countdown: song.export_defaults?.countdown ?? null,
    pitchBars: song.export_defaults?.pitch_bars ?? false
  }
}
