import type { Song } from '@/lib/api'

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
  model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko'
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
