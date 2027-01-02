import type { Song } from '@/lib/api'

const VIDEO_SOURCE_EXTENSIONS = ['webm', 'mp4', 'mov', 'm4v', 'mkv']
export const SOURCE_EXTENSIONS = ['mp3', 'm4a', 'wav', 'flac', 'ogg', ...VIDEO_SOURCE_EXTENSIONS]

function hasExtension(name: string, extensions: readonly string[]): boolean {
  const extension = name.split('.').pop()?.toLowerCase()
  return name.includes('.') && extension !== undefined && extensions.includes(extension)
}

export const isSourceFile = (name: string): boolean => hasExtension(name, SOURCE_EXTENSIONS)
export const isVideoSource = (name: string): boolean => hasExtension(name, VIDEO_SOURCE_EXTENSIONS)
export const canBeSoundOnly = (name: string): boolean => hasExtension(name, ['mp4', 'webm'])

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
