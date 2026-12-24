import { cleanReport, type ErrorFrame, type ErrorReport } from '@shared/errorReport'
import type { SidecarState } from '@shared/ipc'

export const ENGINE_ERROR_PREFIX = 'THEBOOTH_ERROR '

export function engineErrorLine(line: string): ErrorReport | null {
  if (!line.startsWith(ENGINE_ERROR_PREFIX)) return null
  try {
    const value: unknown = JSON.parse(line.slice(ENGINE_ERROR_PREFIX.length))
    return typeof value === 'object' && value !== null ? cleanReport({ ...value, source: 'engine' }) : null
  } catch {
    return null
  }
}

function pythonTraceback(lines: string[]): { kind: string | null; frames: ErrorFrame[] } {
  const frames: ErrorFrame[] = []
  let kind: string | null = null
  for (const line of lines) {
    const place = /^\s*File "(.+)", line (\d+), in (.+)$/.exec(line)
    if (place) {
      frames.unshift({ file: place[1], line: Number(place[2]), call: place[3] })
      kind = null
    } else if (frames.length > 0 && kind === null) {
      kind = /^([A-Za-z_][\w.]*(?:Error|Exception|Interrupt|Exit))(?::|$)/.exec(line)?.[1] ?? null
    }
  }
  return { kind, frames }
}

export function engineStateReport(state: SidecarState): ErrorReport | null {
  if (state.status !== 'failed' && state.status !== 'exited') return null
  const { kind, frames } = pythonTraceback(state.stderrTail)
  return cleanReport({
    source: 'engine', level: 'error', frames,
    kind: kind ?? (state.status === 'failed' ? 'EngineFailed' : 'EngineExited'),
    code: state.status === 'exited' ? state.signal ?? state.code : null,
    note: state.status === 'failed' ? state.message.split(':')[0] : '처리 엔진이 예기치 않게 종료되었습니다.'
  })
}
