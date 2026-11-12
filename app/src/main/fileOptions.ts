import type { FileFilter, OpenFileOptions, SaveFileOptions } from '@shared/ipc'

function isFilter(value: unknown): value is FileFilter {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  return 'name' in value && typeof value.name === 'string' &&
    'extensions' in value && Array.isArray(value.extensions) &&
    value.extensions.every((extension: unknown) => typeof extension === 'string')
}

export function isOpenFileOptions(value: unknown): value is OpenFileOptions {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  return 'title' in value && typeof value.title === 'string' &&
    'filters' in value && Array.isArray(value.filters) && value.filters.every(isFilter)
}

export function isSaveFileOptions(value: unknown): value is SaveFileOptions {
  return isOpenFileOptions(value) &&
    (!('defaultPath' in value) || value.defaultPath === undefined || typeof value.defaultPath === 'string')
}
