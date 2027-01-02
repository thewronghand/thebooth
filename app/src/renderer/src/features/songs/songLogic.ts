import type { AlignmentIssues, ExportDefaults, ExportFormat, ExportRequest, ExportSettings, ExportTrack, Gender, Model, Orientation, Song, SongSummary, Variant, VideoBackground, VisualizerStyle } from '@/lib/api'
import { isTerminal } from '@/lib/jobEvents'

export function unresolvedAlignmentCount(song: SongSummary): number {
  const issues = song.alignment_issues
  return (issues?.failed_blocks ?? []).filter((number) => !(issues?.resolved_blocks ?? []).includes(number)).length
}

export function isUnmade(song: Pick<SongSummary, 'status'>): boolean {
  return song.status.separation === 'none' && song.status.notes === 'none'
}

export function isMaking(song: Pick<SongSummary, 'job'>): boolean {
  return song.job?.kind === 'make' || song.job?.kind === 'prepare'
}

export function isFirstMake(song: Pick<Song, 'status' | 'job' | 'last_job'>): boolean {
  const kind = song.job && song.job.kind !== 'proxy' ? song.job.kind : song.last_job?.kind
  return isUnmade(song) || kind === 'prepare'
}

export function finishedMakeId(song: Pick<Song, 'job' | 'last_job'>): string | null {
  const last = song.last_job
  return song.job?.kind !== 'make' && last?.kind === 'make' && isTerminal(last.status) ? last.id : null
}

export function exportDisabledReason(song: SongSummary): string | null {
  if (song.unreadable) return '읽을 수 없는 곡입니다.'
  if (song.job && song.job.kind !== 'proxy' && song.job.kind !== 'export') return '만드는 중입니다. 작업이 끝난 뒤 내보낼 수 있습니다.'
  if (song.status.separation !== 'ready' || song.status.notes !== 'ready') return '먼저 만들기를 마쳐 주세요.'
  return null
}

export function hasNotes(song: { status: Pick<Song['status'], 'notes'>; note_count?: number }): boolean {
  return song.status.notes === 'ready' && song.note_count !== 0
}

export function hasAlignedLyrics(song: { has_lyrics: boolean; status: Pick<Song['status'], 'alignment'> }): boolean {
  return song.has_lyrics && song.status.alignment === 'ready'
}

export function lyricsStatus(song: Song): string {
  if (!song.has_lyrics) return '가사 없음'
  const prefix = `가사 ${song.lyrics_block_count ?? 0}줄 · `
  if (song.status.alignment !== 'ready') return prefix + (song.last_alignment_result === 'failure' ? '정렬 실패' : '정렬 필요')
  const unresolved = unresolvedAlignmentCount(song)
  return prefix + (unresolved ? `${unresolved}줄 손으로 맞춰야 함` : '정렬 완료')
}

function lineRanges(numbers: number[]): string {
  const ranges: [number, number][] = []
  for (const number of [...new Set(numbers)].sort((a, b) => a - b)) {
    const last = ranges.at(-1)
    if (last && number === last[1] + 1) last[1] = number
    else ranges.push([number, number])
  }
  return ranges.map(([start, end]) => start === end ? `${start}` : `${start}~${end}`).join(', ')
}

export function misalignedLines(issue: AlignmentIssues): string {
  return lineRanges([...issue.failed_blocks, ...issue.short_blocks])
}

export function totalSemitones(variant: Variant): number {
  return variant.key + (variant.gender === 'm2f' ? 5 : variant.gender === 'f2m' ? -5 : 0)
}

export function signedSemitones(value: number): string {
  return value > 0 ? `+${value}` : `${value}`
}

export function genderName(gender: Gender): string | null {
  return gender === 'm2f' ? '남→여' : gender === 'f2m' ? '여→남' : null
}

export function toggleFormat(formats: ExportSettings['formats'], format: ExportFormat, on: boolean): ExportFormat[] {
  return (['mp3', 'mp4', 'boothplay'] as const).filter((item) => item === format ? on : formats.includes(item))
}

export function toggleTrack(tracks: ExportTrack[], track: ExportTrack, on: boolean): ExportTrack[] {
  return (['mr', 'vocals'] as const).filter((item) => item === track ? on : tracks.includes(item))
}

export function trackMark(tracks: ExportTrack[]): string {
  if (!tracks.includes('vocals')) return ''
  return tracks.includes('mr') ? ' 보컬+MR' : ' 보컬'
}

export function variantLabel(variant: Variant): string {
  const signed = (value: number) => value > 0 ? `+${value}` : `${value}`
  const base = variant.gender === 'm2f' ? '남→여 +5' : variant.gender === 'f2m' ? '여→남 -5' : ''
  const key = variant.key ? `키 ${signed(variant.key)}` : ''
  return [base, key].filter(Boolean).join(' ') || '원키'
}

export function addVariant(variants: Variant[], variant: Variant): { variants: Variant[]; error: string | null } {
  if (!Number.isInteger(variant.key) || variant.key < -12 || variant.key > 12 || Math.abs(totalSemitones(variant)) > 12) return { variants, error: '최종 반음은 -12부터 +12까지 가능합니다.' }
  if (variants.length >= 12) return { variants, error: '키는 최대 12개까지 추가할 수 있습니다.' }
  if (variants.some((item) => item.key === variant.key && item.gender === variant.gender)) return { variants, error: '이미 추가한 키입니다.' }
  return { variants: [...variants, variant], error: null }
}

export function removeVariant(variants: Variant[], variant: Variant): Variant[] {
  return variants.filter((item) => item.key !== variant.key || item.gender !== variant.gender)
}

export function initialExport(defaults: ExportDefaults | null): ExportSettings {
  const initial: ExportSettings = { formats: ['mp3'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, tracks: ['mr'], output_dir: '', resolution: '1280x720', box: null, box_opacity: 60 }
  if (!defaults) return initial
  const kept = { ...defaults }
  delete kept.mr_method
  delete kept.save_vocals
  return { ...initial, ...kept, formats: [...(defaults.formats ?? initial.formats)], variants: (defaults.variants ?? initial.variants).map((variant) => ({ ...variant })) }
}

export function exportRequest(form: ExportSettings, style: VisualizerStyle, orientation: Orientation): ExportRequest {
  const { box, background, ...other } = form
  return { ...other, ...(box == null ? {} : { box }), ...(background == null ? {} : { background }), formats: [...form.formats], tracks: form.tracks.length ? [...form.tracks] : ['mr'], variants: form.variants.map(({ key, gender }) => ({ key, gender })), file_name: form.file_name?.trim() || null, visualizer_style: style, orientation }
}

export function selectedBackground(form: ExportSettings, song: Song): VideoBackground {
  if (!song.source?.video && form.background === 'source') return song.background ? 'image' : 'solid'
  return form.background ?? (song.source?.video ? 'source' : song.background ? 'image' : 'solid')
}

function hasSongDetails(song: SongSummary): song is Song {
  return 'source' in song && 'background' in song
}

export function boxEnabled(form: ExportSettings, nonSolidBackground: boolean): boolean {
  return form.box ?? nonSolidBackground
}

export function committedBoxOpacity(draft: string, previous: number): number {
  if (!draft.trim()) return previous
  const value = Number(draft)
  return Number.isFinite(value) ? Math.max(10, Math.min(100, Math.round(value))) : previous
}

export const PRACTICE_FILE_LABEL = '폰용 연습 파일'

export function showsScreen(form: ExportSettings): boolean {
  return form.formats.some((format) => format !== 'mp3')
}

export function madePerKey(form: ExportSettings): boolean {
  return form.formats.some((format) => format !== 'boothplay')
}

export function practiceOnly(form: ExportSettings): boolean {
  return form.formats.length > 0 && !madePerKey(form)
}

export function previewTracks(form: ExportSettings): ExportTrack[] {
  return practiceOnly(form) ? ['mr'] : form.tracks
}

export interface ScreenProblem { message: string; settings: boolean }

export function screenProblem(song: SongSummary, models: Model[] | null, format: 'mp4' | 'boothplay', requireLyrics = true): ScreenProblem | null {
  const [topic, object] = format === 'mp4' ? ['MP4는', 'MP4를'] : [`${PRACTICE_FILE_LABEL}은`, `${PRACTICE_FILE_LABEL}을`]
  if (requireLyrics && (!song.has_lyrics || song.status.alignment !== 'ready')) return { message: `${topic} 가사를 추가하고 만들기를 마쳐야 합니다.`, settings: false }
  if (!models) return { message: '처리 도구 상태를 확인하는 중입니다.', settings: false }
  if (!models.some((model) => model.arch === 'ffmpeg' && model.installed && model.supported)) return { message: `${object} 사용하려면 환경 설정에서 ffmpeg를 받아 주세요.`, settings: true }
  return null
}

export function missingMakeModels(song: Song, models: Model[] | null): boolean {
  const needSeparation = song.status.separation !== 'ready'
  const needPitch = song.status.notes !== 'ready' && song.make_settings.pitch_extractor === 'rmvpe'
  const needAlignment = song.has_lyrics && song.status.alignment !== 'ready'
  if (!needSeparation && !needPitch && !needAlignment) return false
  if (!models) return true
  const available = (id: string) => models.some((model) => model.id === id && model.installed && model.supported)
  return (needSeparation && !available(song.make_settings.model_id)) ||
    (needPitch && !available('rmvpe')) || (needAlignment && !available('whisper-large-v3'))
}

export function exportProblem(song: SongSummary, form: ExportSettings, models: Model[] | null): string | null {
  if (song.status.separation !== 'ready') return '먼저 보컬 분리를 만들어 주세요.'
  if (form.guide && song.status.notes !== 'ready') return '가이드에 필요한 음표를 먼저 만들어 주세요.'
  if (!form.formats.length) return '내보낼 형식을 선택해 주세요.'
  if (madePerKey(form) && !form.tracks.length) return '보컬이나 MR을 선택해 주세요.'
  if (showsScreen(form)) {
    const reason = screenProblem(song, models, form.formats.includes('mp4') ? 'mp4' : 'boothplay', form.lyrics !== false)
    if (reason) return reason.message
    if (hasSongDetails(song)) {
      if (form.background === 'source' && !song.source?.video) return '원본 영상 배경은 영상 원본 곡에서만 선택할 수 있습니다.'
      if (selectedBackground(form, song) === 'image' && !song.background) return '배경 이미지를 먼저 선택해 주세요.'
    }
  }
  if (!form.variants.length || form.variants.length > 12) return '키를 1개 이상 선택해 주세요.'
  if (!form.output_dir) return '저장 폴더를 선택해 주세요.'
  return null
}

export function currentJobId(song: Song, requested: string | null): string | null {
  return song.job?.job_id ?? requested ?? song.last_job?.id ?? null
}

export function genderFromValue(value: string): Gender {
  return value === 'm2f' || value === 'f2m' ? value : null
}
