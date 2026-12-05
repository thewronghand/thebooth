import type { ExportDefaults, ExportSettings, Gender, JobSnapshot, Model, Song, SongSummary, Variant, VideoBackground } from '@/lib/api'

export function unresolvedAlignmentCount(song: SongSummary): number {
  const issues = song.alignment_issues
  return (issues?.failed_blocks ?? []).filter((number) => !(issues?.resolved_blocks ?? []).includes(number)).length
}

export function exportDisabledReason(song: SongSummary): string | null {
  if (song.unreadable) return '읽을 수 없는 곡입니다.'
  // 내보내는 중에는 아이콘으로 진행 표시를 다시 연다(사용자 결정 4)
  if (song.job && song.job.kind !== 'proxy' && song.job.kind !== 'export') return '만드는 중입니다. 작업이 끝난 뒤 내보낼 수 있습니다.'
  if (song.status.separation !== 'ready' || song.status.notes !== 'ready') return '먼저 만들기를 마쳐 주세요.'
  return null
}

export function lyricsStatus(song: Song): string {
  if (!song.has_lyrics) return '가사 없음'
  const prefix = `가사 ${song.lyrics_block_count ?? 0}줄 · `
  if (song.status.alignment !== 'ready') return prefix + (song.last_alignment_result === 'failure' ? '정렬 실패' : '정렬 필요')
  const unresolved = unresolvedAlignmentCount(song)
  return prefix + (unresolved ? `${unresolved}줄 손으로 맞춰야 함` : '정렬 완료')
}

/** MR 방식 이름과 한 줄 설명(내보내기 설정·믹서 공통). */
export const MR_METHODS = {
  stems: { label: '스템', hint: '분리 모델이 만든 반주를 그대로 MR로 써요. 보통 더 깨끗해요.' },
  subtract: { label: '원곡에서 보컬 빼기', hint: '원곡에서 분리한 보컬을 빼요. 모델이 놓친 잔향 같은 소리까지 MR에 남아요.' }
} as const

export function totalSemitones(variant: Variant): number {
  return variant.key + (variant.gender === 'm2f' ? 5 : variant.gender === 'f2m' ? -5 : 0)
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
  const initial: ExportSettings = { formats: ['mp3'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '', resolution: '1280x720', box: null, box_opacity: 60 }
  return defaults ? { ...initial, ...defaults, formats: [...(defaults.formats ?? initial.formats)], variants: (defaults.variants ?? initial.variants).map((variant) => ({ ...variant })) } : initial
}

export function exportRequest(form: ExportSettings): ExportSettings {
  const { box, background, ...other } = form
  return { ...other, ...(box == null ? {} : { box }), ...(background == null ? {} : { background }), formats: [...form.formats], variants: form.variants.map(({ key, gender }) => ({ key, gender })) }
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

export function mp4Reason(song: SongSummary, models: Model[] | null, requireLyrics = true): string | null {
  if (requireLyrics && (!song.has_lyrics || song.status.alignment !== 'ready')) return 'MP4는 가사를 추가하고 만들기를 마쳐야 합니다.'
  if (!models) return '처리 도구 상태를 확인하는 중입니다.'
  if (!models.some((model) => model.arch === 'ffmpeg' && model.installed && model.supported)) return 'MP4를 사용하려면 준비 화면에서 ffmpeg를 받아 주세요.'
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
  if (form.formats.includes('mp4')) {
    const reason = mp4Reason(song, models, form.lyrics !== false)
    if (reason) return reason
    if (hasSongDetails(song)) {
      if (form.background === 'source' && !song.source?.video) return '원본 영상 배경은 영상 원본 곡에서만 선택할 수 있습니다.'
      if (selectedBackground(form, song) === 'image' && !song.background) return '배경 이미지를 먼저 선택해 주세요.'
    }
  }
  if (!form.variants.length || form.variants.length > 12) return '키를 1개 이상 선택해 주세요.'
  if (!form.output_dir) return '저장 폴더를 선택해 주세요.'
  return null
}

export function songStatus(song: SongSummary, snapshot: JobSnapshot | null): string {
  if (song.unreadable) return '읽을 수 없는 곡'
  const active = snapshot && snapshot.id === song.job?.job_id ? snapshot : null
  if (song.job && !active) return song.job.status === 'queued' ? '대기 중' : song.job.kind === 'export' ? '내보내는 중' : '만드는 중'
  if (song.job && active?.status === 'queued') return '대기 중'
  if (song.job && active?.status === 'running') {
    const percent = active.progress === null ? '' : ` ${Math.round(active.progress * 100)}%`
    return `${song.job.kind === 'export' ? '내보내는 중' : '만드는 중'}${percent}`
  }
  const steps = [song.status.separation, song.status.notes, ...(song.has_lyrics ? [song.status.alignment] : [])]
  if (steps.every((step) => step === 'ready')) return '만들기 완료'
  if (steps.every((step) => step === 'none')) return '만들기 전'
  return '다시 만들기 필요'
}

export function currentJobId(song: Song, requested: string | null): string | null {
  return song.job?.job_id ?? requested ?? song.last_job?.id ?? null
}

export function genderFromValue(value: string): Gender {
  return value === 'm2f' || value === 'f2m' ? value : null
}

export function previousRegularModel(current: string, next: string, previous: string): string {
  const karaoke = 'melband-roformer-karaoke'
  if (next !== karaoke) return next
  return current === karaoke ? previous : current
}
