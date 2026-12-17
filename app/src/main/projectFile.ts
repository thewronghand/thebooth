import { basename, extname, isAbsolute, resolve } from 'node:path'
import type { ProjectWindowState, SaveProjectOptions } from '@shared/ipc'

export const BOOTH_EXTENSION = '.booth'
export const UNTITLED_NAME = '제목 없음'

const FORBIDDEN_NAME_CHARS = new Set('/\\:*?"<>|')
const LAST_CONTROL_CHAR_CODE = 0x1f

const isForbiddenNameChar = (char: string): boolean => FORBIDDEN_NAME_CHARS.has(char) || char.charCodeAt(0) <= LAST_CONTROL_CHAR_CODE

export function sanitizeFileName(name: string): string {
  // 외부 제약: Windows는 파일 이름 끝의 점·공백을 지운다.
  const cleaned = Array.from(name, (char) => isForbiddenNameChar(char) ? '_' : char).join('').trim().replace(/[. ]+$/, '')
  return cleaned || UNTITLED_NAME
}

export function isBoothPath(path: string): boolean {
  return extname(path).toLowerCase() === BOOTH_EXTENSION
}

export function ensureBoothExtension(path: string): string {
  return isBoothPath(path) ? path : `${path}${BOOTH_EXTENSION}`
}

export function boothPathsFromArgv(argv: readonly string[], cwd: string): string[] {
  return argv.filter((arg) => !arg.startsWith('-') && isBoothPath(arg)).map((arg) => isAbsolute(arg) ? arg : resolve(cwd, arg))
}

export function windowTitle(state: ProjectWindowState | null): string {
  if (!state || (state.path === null && state.title === null)) return 'thebooth'
  const name = state.path ? basename(state.path) : (state.title?.trim() || UNTITLED_NAME)
  return `${name}${state.dirty ? ' •' : ''} - thebooth`
}

export function needsOverwriteConfirm(chosen: string, final: string, finalExists: boolean): boolean {
  return chosen !== final && finalExists
}

export function isProjectWindowState(value: unknown): value is ProjectWindowState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  return 'path' in value && (value.path === null || (typeof value.path === 'string' && isAbsolute(value.path))) &&
    'title' in value && (value.title === null || typeof value.title === 'string') &&
    'dirty' in value && typeof value.dirty === 'boolean' &&
    (!('unsaved' in value) || value.unsaved === undefined || typeof value.unsaved === 'boolean')
}

export function closeGuardDirty(state: ProjectWindowState | null): boolean {
  return Boolean(state && (state.dirty || state.unsaved))
}

export function isSaveProjectOptions(value: unknown): value is SaveProjectOptions {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  return 'defaultName' in value && typeof value.defaultName === 'string'
}

export class OpenRequestQueue {
  private pending: string[] = []
  private isReady = false

  push(path: string): boolean {
    if (this.isReady) return true
    if (!this.pending.includes(path)) this.pending.push(path)
    return false
  }

  ready(): string[] {
    this.isReady = true
    const paths = this.pending
    this.pending = []
    return paths
  }

  reset(): void {
    this.isReady = false
  }
}
