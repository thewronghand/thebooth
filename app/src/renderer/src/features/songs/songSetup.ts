import { errorMessage, type Api, type Song } from '@/lib/api'

export const SOURCE_EXTENSIONS = ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'webm', 'mp4', 'mov', 'm4v', 'mkv']

export function isSourceFile(name: string): boolean {
  const extension = name.split('.').pop()?.toLowerCase()
  return name.includes('.') && extension !== undefined && SOURCE_EXTENSIONS.includes(extension)
}

export interface SetupForm {
  sourcePath: string
  title: string
  modelId: string
  pitchExtractor: Song['make_settings']['pitch_extractor']
}

export const DEFAULT_MAKE_SETTINGS: Song['make_settings'] = {
  model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja'
}

export function filename(path: string): string {
  return path.split(/[\\/]/).pop() ?? ''
}

export function defaultTitle(path: string): string {
  const name = filename(path)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

export function initialSetup(song: Song | null, sourcePath = ''): SetupForm {
  return {
    sourcePath, title: song?.title ?? defaultTitle(sourcePath),
    modelId: song?.make_settings.model_id ?? DEFAULT_MAKE_SETTINGS.model_id,
    pitchExtractor: song?.make_settings.pitch_extractor ?? DEFAULT_MAKE_SETTINGS.pitch_extractor
  }
}

function changedSettings(form: SetupForm, current: Song['make_settings']): Partial<Song['make_settings']> {
  return {
    ...(form.modelId !== current.model_id && { model_id: form.modelId }),
    ...(form.pitchExtractor !== current.pitch_extractor && { pitch_extractor: form.pitchExtractor })
  }
}

type SetupApi = Pick<Api, 'addSong' | 'updateSong' | 'makeSong'>
interface SetupResult { song: Song; error: string | null }

export async function createAndMakeSong(api: SetupApi, form: SetupForm): Promise<SetupResult> {
  let song = await api.addSong(form.sourcePath, form.title.trim())
  const changed = changedSettings(form, song.make_settings)
  if (Object.keys(changed).length) {
    try { song = await api.updateSong(song.id, { make_settings: changed }) }
    catch (reason) { return { song, error: `곡은 추가됐지만 만들기 설정을 저장하지 못했습니다. ${errorMessage(reason, '설정을 확인해 주세요.')}` } }
  }
  try { await api.makeSong(song.id) }
  catch (reason) { return { song, error: `곡은 추가됐지만 만들기 시작에 실패했습니다. ${errorMessage(reason, '상세에서 다시 시도해 주세요.')}` } }
  return { song, error: null }
}

export async function saveMakeSettings(api: SetupApi, song: Song, form: SetupForm): Promise<SetupResult> {
  const changed = changedSettings(form, song.make_settings)
  if (!Object.keys(changed).length) return { song, error: null }
  try { return { song: await api.updateSong(song.id, { make_settings: changed }), error: null } }
  catch (reason) { return { song, error: `만들기 설정을 저장하지 못했습니다. ${errorMessage(reason, '다시 시도해 주세요.')}` } }
}
