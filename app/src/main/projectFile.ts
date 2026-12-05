import { basename, extname, isAbsolute, resolve } from 'node:path'
import type { ProjectWindowState, SaveProjectOptions } from '@shared/ipc'

export const BOOTH_EXTENSION = '.booth'
export const UNTITLED_NAME = '제목 없음'

// 파일 이름에 쓸 수 없는 문자(Windows 금지 문자 + 경로 구분자 + 제어 문자)
// eslint-disable-next-line no-control-regex
const FORBIDDEN_NAME_CHARS = /[/\\:*?"<>|\u0000-\u001f]/g

/** 렌더러가 넘긴 기본 이름(예: "<제목> - <가수>")을 파일 이름으로 쓸 수 있게 정리한다. 확장자는 붙이지 않는다. */
export function sanitizeFileName(name: string): string {
  // Windows는 끝의 점·공백을 지운다. 지워진 뒤 빈 이름이 되면 기본 이름을 쓴다.
  const cleaned = name.replace(FORBIDDEN_NAME_CHARS, '_').trim().replace(/[. ]+$/, '')
  return cleaned || UNTITLED_NAME
}

export function isBoothPath(path: string): boolean {
  return extname(path).toLowerCase() === BOOTH_EXTENSION
}

/** 확장자가 .booth가 아니면 붙인다(대소문자 무시). */
export function ensureBoothExtension(path: string): string {
  return isBoothPath(path) ? path : `${path}${BOOTH_EXTENSION}`
}

/** 시작 인자(첫 실행·두 번째 인스턴스)에서 .booth 경로만 골라 절대 경로로 돌려준다. */
export function boothPathsFromArgv(argv: readonly string[], cwd: string): string[] {
  return argv.filter((arg) => !arg.startsWith('-') && isBoothPath(arg)).map((arg) => isAbsolute(arg) ? arg : resolve(cwd, arg))
}

/** 창 제목: "<파일 이름> • - thebooth"(저장 안 됨이면 •). 열린 프로젝트가 없으면 "thebooth". */
export function windowTitle(state: ProjectWindowState | null): string {
  if (!state) return 'thebooth'
  const name = state.path ? basename(state.path) : (state.title?.trim() || UNTITLED_NAME)
  return `${name}${state.dirty ? ' •' : ''} - thebooth`
}

/** 대화상자가 고른 경로에 메인이 .booth를 덧붙였고 그 파일이 이미 있으면 덮어쓰기 확인이 필요하다(대화상자의 확인은 원래 이름에만 걸렸다). */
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

/** 창 닫기·종료를 가로챌지: 프로젝트가 dirty거나 편집기에 반영 안 된 편집이 있으면. */
export function closeGuardDirty(state: ProjectWindowState | null): boolean {
  return Boolean(state && (state.dirty || state.unsaved))
}

export function isSaveProjectOptions(value: unknown): value is SaveProjectOptions {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  return 'defaultName' in value && typeof value.defaultName === 'string'
}

/**
 * 렌더러가 준비되기 전에 들어온 열기 요청(시작 인자·macOS open-file)을 보관한다.
 * push가 true를 돌려주면 바로 보내도 된다. ready는 보관했던 경로를 돌려주고 이후 요청은 바로 보낸다.
 */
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

  /** 렌더러가 다시 읽히는 중이면 준비 신호를 다시 기다린다. */
  reset(): void {
    this.isReady = false
  }
}
