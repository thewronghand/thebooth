import type { JobSnapshot, JobStage, MakeRequest, MakeResult, Model } from '@/lib/api'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'

export const GENDER_SHIFT = 5
export type Gender = 'm2f' | 'f2m' | null
export type MakeStage = Exclude<JobStage, 'download'>
export type OutputSelection = { mode: 'fixed'; path: string } | { mode: 'folder'; folder: string; extension: string }
export type InputChangedNotice = 'paths' | 'lyrics' | null

export interface MakeFormState {
  inputPath: string
  inputChangedNotice: InputChangedNotice
  outputOverride: OutputSelection | null
  modelId: string
  karaoke: boolean
  key: number
  gender: Gender
  guide: boolean
  guideLevelDb: number
  pitchExtractor: 'fcpe' | 'rmvpe'
  video: boolean
  lyricsPath: string
  lyricsExtraPath: string
  lyricsLang: 'ja' | 'ko' | 'en' | 'zh'
  videoOverride: OutputSelection | null
  mrMethod: 'stems' | 'subtract'
  saveVocals: boolean
  vocalsOverride: OutputSelection | null
}

export function initialMakeForm(): MakeFormState {
  return {
    inputPath: '', inputChangedNotice: null, outputOverride: null, modelId: 'htdemucs', karaoke: false, key: 0,
    gender: null, guide: false, guideLevelDb: -6, pitchExtractor: 'fcpe', video: false,
    lyricsPath: '', lyricsExtraPath: '', lyricsLang: 'ja', videoOverride: null,
    mrMethod: 'stems', saveVocals: false, vocalsOverride: null
  }
}

export function totalSemitones(key: number, gender: Gender): number {
  return key + (gender === 'm2f' ? GENDER_SHIFT : gender === 'f2m' ? -GENDER_SHIFT : 0)
}

export function pathParts(path: string): { folder: string; name: string; stem: string } {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  const folder = index < 0 ? '' : path.slice(0, index + 1)
  const name = path.slice(index + 1)
  const dot = name.lastIndexOf('.')
  return { folder, name, stem: dot > 0 ? name.slice(0, dot) : name }
}

export function defaultOutputPaths(input: string, semitones: number): { mr: string; video: string; vocals: string } {
  if (!input) return { mr: '', video: '', vocals: '' }
  const { folder, stem } = pathParts(input)
  const suffix = semitones === 0 ? '' : `_${semitones > 0 ? '+' : ''}${semitones}`
  return { mr: `${folder}${stem}_MR${suffix}.mp3`, video: `${folder}${stem}_가사.mp4`, vocals: `${folder}${stem}_보컬.mp3` }
}

function keepOutputFolder(selection: OutputSelection | null): OutputSelection | null {
  if (!selection || selection.mode === 'folder') return selection
  const { folder, name } = pathParts(selection.path)
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 ? name.slice(dot) : ''
  return { mode: 'folder', folder, extension }
}

function outputPath(selection: OutputSelection | null, defaultPath: string): string {
  if (!selection) return defaultPath
  if (selection.mode === 'fixed') return selection.path
  return defaultPath ? `${selection.folder}${pathParts(defaultPath).stem}${selection.extension}` : ''
}

export function makeOutputPaths(form: MakeFormState): { mr: string; video: string; vocals: string } {
  const defaults = defaultOutputPaths(form.inputPath, totalSemitones(form.key, form.gender))
  return {
    mr: outputPath(form.outputOverride, defaults.mr),
    video: outputPath(form.videoOverride, defaults.video),
    vocals: form.vocalsOverride ? outputPath(form.vocalsOverride, defaults.vocals) : ''
  }
}

export function changeInput(form: MakeFormState, inputPath: string): MakeFormState {
  if (form.inputPath === inputPath) return form
  if (!form.inputPath) return { ...form, inputPath, inputChangedNotice: null }
  return {
    ...form, inputPath, inputChangedNotice: form.lyricsPath || form.lyricsExtraPath || form.inputChangedNotice === 'lyrics' ? 'lyrics' : 'paths',
    outputOverride: keepOutputFolder(form.outputOverride),
    videoOverride: keepOutputFolder(form.videoOverride),
    vocalsOverride: keepOutputFolder(form.vocalsOverride),
    lyricsPath: '', lyricsExtraPath: ''
  }
}

export function changeLyricFile(form: MakeFormState, field: 'lyricsPath' | 'lyricsExtraPath', path: string): MakeFormState {
  return { ...form, [field]: path, inputChangedNotice: path ? null : form.inputChangedNotice }
}

export function makeRequest(form: MakeFormState): MakeRequest {
  const paths = makeOutputPaths(form)
  return {
    input_path: form.inputPath,
    output_path: paths.mr,
    key: form.key,
    gender: form.gender,
    model_id: form.karaoke ? 'melband-roformer-karaoke' : form.modelId,
    mr_method: form.mrMethod,
    vocals_output: form.saveVocals ? paths.vocals || null : null,
    guide: form.guide,
    guide_level_db: form.guide ? form.guideLevelDb : -6,
    pitch_extractor: form.guide ? form.pitchExtractor : 'fcpe',
    lyrics: form.video ? form.lyricsPath || null : null,
    lyrics_extra: form.video ? form.lyricsExtraPath || null : null,
    lyrics_lang: form.video ? form.lyricsLang : 'ja',
    video_output: form.video ? paths.video : null
  }
}

export function clearInputOutputs(form: MakeFormState): MakeFormState {
  return { ...form, inputPath: '', inputChangedNotice: null, outputOverride: null, lyricsPath: '', lyricsExtraPath: '', videoOverride: null, vocalsOverride: null }
}

export function makeValidation(form: MakeFormState, models: Model[] | null): string | null {
  const total = totalSemitones(form.key, form.gender)
  if (total < -12 || total > 12) return '최종 반음은 -12부터 +12까지 가능합니다.'
  if (!form.inputPath) return '음원 파일을 선택해 주세요.'
  if (!models) return '모델 목록을 확인해 주세요.'
  const modelId = form.karaoke ? 'melband-roformer-karaoke' : form.modelId
  if (!models.some((model) => model.id === modelId && model.purpose === 'vocal-separation' && model.installed && model.supported)) return '선택한 모델을 준비 화면에서 받아 주세요.'
  if (form.guide && form.pitchExtractor === 'rmvpe' && !models.some((model) => model.id === 'rmvpe' && model.installed && model.supported)) return 'RMVPE 모델을 준비 화면에서 받아 주세요.'
  if (form.video && !form.lyricsPath) return '가사 파일을 선택해 주세요.'
  if (form.video && !makeRequest(form).video_output) return '영상 저장 위치를 선택해 주세요.'
  if (form.saveVocals && !makeOutputPaths(form).vocals) return '보컬 저장 위치를 선택해 주세요.'
  if (!makeRequest(form).output_path) return 'MR 저장 위치를 선택해 주세요.'
  return null
}

export const stageLabels: Record<MakeStage, string> = {
  load: '불러오기', separate: '보컬 분리', pitch: '음높이 추출',
  align: '가사 정렬', render: '영상 만들기', write: '저장'
}

export function makeStages(guide: boolean, video: boolean): MakeStage[] {
  return ['load', 'separate', ...(guide ? ['pitch' as const] : []), 'write', ...(video ? ['align' as const, 'render' as const] : [])]
}

export interface StageHistory { farthestIndex: number }
export const initialStageHistory: StageHistory = { farthestIndex: -1 }

export interface MakeJobInfo { id: string; guide: boolean; video: boolean; startedAt: number }
export interface MakeSessionState {
  engineKey: string | null
  job: MakeJobInfo | null
  lastStatus: JobSnapshot['status'] | null
  result: JobSnapshot | null
  lost: boolean
  history: StageHistory
}

export function transitionMakeEngine(session: MakeSessionState, engineKey: string | null): MakeSessionState {
  if (session.engineKey === engineKey) return session
  if (session.result && isTerminal(session.result.status)) return { ...session, engineKey, job: null, lost: false }
  return {
    engineKey, job: null, lastStatus: null, result: null,
    lost: session.lost || Boolean(session.job),
    history: initialStageHistory
  }
}

export function recordStage(history: StageHistory, stage: JobStage | null, stages: MakeStage[]): StageHistory {
  if (!stage || stage === 'download') return history
  const index = stages.indexOf(stage)
  return index > history.farthestIndex ? { farthestIndex: index } : history
}

export function recordMakeSnapshot(session: MakeSessionState, snapshot: JobSnapshot): MakeSessionState {
  if (!session.job || snapshot.id !== session.job.id) return session
  const history = recordStage(session.history, snapshot.stage, makeStages(session.job.guide, session.job.video))
  const result = isTerminal(snapshot.status) ? snapshot : null
  if (history === session.history && session.lastStatus === snapshot.status && session.result === result) return session
  return { ...session, history, lastStatus: snapshot.status, result }
}

export function stageDisplay(stage: MakeStage, current: JobStage | null, status: JobSnapshot['status'], history: StageHistory, stages: MakeStage[]): 'done' | 'current' | 'pending' {
  if (status === 'done') return 'done'
  if (stage === current) return 'current'
  const index = stages.indexOf(stage)
  const currentIndex = current && current !== 'download' ? stages.indexOf(current) : -1
  if (index < 0) return 'pending'
  if (index < currentIndex || index < history.farthestIndex ||
    (index === history.farthestIndex && currentIndex >= 0 && currentIndex < history.farthestIndex)) return 'done'
  return 'pending'
}

export function cacheLabels(result: MakeResult): { separation: string; notes: string; alignment: string } {
  const label = (used: boolean, hit: boolean) => !used ? '미사용' : hit ? '재사용' : '새로 처리'
  return {
    separation: label(true, result.cache_hit),
    notes: label(result.guide, result.note_cache_hit),
    alignment: label(Boolean(result.video_output), result.alignment_cache_hit)
  }
}

export type MakeDisplayState = 'form' | 'connecting' | 'connection-error' | JobSnapshot['status']
export function makeDisplayState(jobId: string | null, state: JobEventsState): MakeDisplayState {
  if (!jobId) return 'form'
  if (state.error) return 'connection-error'
  if (!state.snapshot || state.snapshot.id !== jobId) return 'connecting'
  return state.snapshot.status
}
