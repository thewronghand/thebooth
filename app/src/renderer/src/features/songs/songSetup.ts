import { errorMessage, type Api, type Song } from '@/lib/api'

export interface SetupForm {
  sourcePath: string
  title: string
  modelId: string
  pitchExtractor: Song['make_settings']['pitch_extractor']
  lyricsLang: string
  lyricsPath: string
  lyricsExtraPath: string
  removeLyrics: boolean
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
    sourcePath,
    title: song?.title ?? defaultTitle(sourcePath),
    modelId: song?.make_settings.model_id ?? DEFAULT_MAKE_SETTINGS.model_id,
    pitchExtractor: song?.make_settings.pitch_extractor ?? DEFAULT_MAKE_SETTINGS.pitch_extractor,
    lyricsLang: song?.make_settings.lyrics_lang ?? DEFAULT_MAKE_SETTINGS.lyrics_lang,
    lyricsPath: '', lyricsExtraPath: '', removeLyrics: false
  }
}

function settings(form: SetupForm): Song['make_settings'] {
  return { model_id: form.modelId, pitch_extractor: form.pitchExtractor, lyrics_lang: form.lyricsLang }
}

function changedSettings(form: SetupForm, current: Song['make_settings']): Partial<Song['make_settings']> {
  const wanted = settings(form)
  return {
    ...(wanted.model_id !== current.model_id && { model_id: wanted.model_id }),
    ...(wanted.pitch_extractor !== current.pitch_extractor && { pitch_extractor: wanted.pitch_extractor }),
    ...(wanted.lyrics_lang !== current.lyrics_lang && { lyrics_lang: wanted.lyrics_lang })
  }
}

type SetupApi = Pick<Api, 'addSong' | 'setLyrics' | 'deleteLyrics' | 'updateSong' | 'makeSong'>
interface SetupResult { song: Song; error: string | null }

// Once addSong succeeds, every failure carries the existing song back to the caller.
export async function createAndMakeSong(api: SetupApi, form: SetupForm): Promise<SetupResult> {
  let song = await api.addSong(form.sourcePath, form.title.trim())
  const failures: string[] = []
  if (form.lyricsPath) {
    try {
      song = await api.setLyrics(song.id, { lyrics_path: form.lyricsPath, lyrics_extra_path: form.lyricsExtraPath || null, lyrics_lang: form.lyricsLang })
    } catch (reason) {
      failures.push(`가사 저장에 실패했습니다. ${errorMessage(reason, '가사 파일을 확인해 주세요.')}`)
    }
  }
  if (Object.keys(changedSettings(form, DEFAULT_MAKE_SETTINGS)).length) {
    try {
      song = await api.updateSong(song.id, { make_settings: settings(form) })
    } catch (reason) {
      failures.push(`만들기 설정 저장에 실패했습니다. ${errorMessage(reason, '설정을 확인해 주세요.')}`)
    }
  }
  if (failures.length) return { song, error: `곡은 추가됐지만 ${failures.join(' ')} 만들기는 시작하지 않았습니다.` }
  try {
    await api.makeSong(song.id)
  } catch (reason) {
    return { song, error: `곡은 추가됐지만 만들기 시작에 실패했습니다. ${errorMessage(reason, '상세에서 다시 시도해 주세요.')}` }
  }
  return { song, error: null }
}

export async function saveMakeSettings(api: SetupApi, original: Song, form: SetupForm): Promise<SetupResult> {
  let song = original
  if (form.removeLyrics && song.has_lyrics) {
    try { song = await api.deleteLyrics(song.id) }
    catch (reason) { return { song, error: `가사를 지우지 못했습니다. ${errorMessage(reason, '다시 시도해 주세요.')}` } }
  } else if (form.lyricsPath) {
    try {
      song = await api.setLyrics(song.id, { lyrics_path: form.lyricsPath, lyrics_extra_path: form.lyricsExtraPath || null, lyrics_lang: form.lyricsLang })
    } catch (reason) { return { song, error: `가사를 저장하지 못했습니다. ${errorMessage(reason, '가사 파일을 확인해 주세요.')}` } }
  }
  const changed = changedSettings(form, song.make_settings)
  if (Object.keys(changed).length) {
    try { song = await api.updateSong(song.id, { make_settings: changed }) }
    catch (reason) {
      const partial = song !== original ? '가사 변경은 저장됐지만 만들기 설정을 저장하지 못했습니다.' : '만들기 설정을 저장하지 못했습니다.'
      return { song, error: `${partial} ${errorMessage(reason, '다시 시도해 주세요.')}` }
    }
  }
  return { song, error: null }
}
