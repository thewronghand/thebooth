export type ErrorSource = 'main' | 'renderer' | 'engine' | 'setup' | 'phone'
export type ErrorLevel = 'error' | 'warning'

export interface ErrorFrame {
  file: string
  line: number | null
  call: string | null
}

export interface ErrorGpu {
  name: string | null
  memory_bytes: number | null
  driver: string | null
  code: number | null
}

export interface ErrorReport {
  source: ErrorSource
  level: ErrorLevel
  kind: string
  code: string | null
  note: string | null
  frames: ErrorFrame[]
  gpu?: ErrorGpu
}

export interface ErrorSharing {
  available: boolean
  consent: 'on' | 'off' | null
  asking: 'first' | 'renew' | null
}

export const NO_ERROR_SHARING: ErrorSharing = { available: false, consent: null, asking: null }

const HIDDEN_FILE = '(외부)'
const MAX_FRAMES = 30
const MAX_NOTE = 100
const SOURCES: readonly unknown[] = ['main', 'renderer', 'engine', 'setup', 'phone'] satisfies ErrorSource[]
const CODE_FILE = /^[\w.-]{1,80}\.(?:js|mjs|cjs|ts|tsx|py)$/
const NODE_MODULE = /^node:[\w/]{1,60}$/
const CALL = /^[\w$.<>[\]# ]{1,100}$/
const KIND = /^[A-Za-z_][\w.]{0,79}$/
const CODE = /^[\w-]{1,40}$/
const GPU_NAME = /^[A-Za-z0-9][\w .()+-]{0,79}$/
const DRIVER = /^\d+(?:\.\d+){1,3}$/

function fileName(location: string): string {
  if (NODE_MODULE.test(location)) return location
  const name = location.split(/[?#]/)[0].split(/[\\/]/).at(-1) ?? ''
  return CODE_FILE.test(name) ? name : HIDDEN_FILE
}

function frame(location: string, line: unknown, call: unknown): ErrorFrame {
  return {
    file: fileName(location),
    line: Number.isSafeInteger(line) ? Number(line) : null,
    call: typeof call === 'string' && CALL.test(call) ? call : null
  }
}

function codeOf(value: unknown): string | null {
  return (typeof value === 'string' || typeof value === 'number') && CODE.test(String(value)) ? String(value) : null
}

function gpuOf(value: unknown): ErrorGpu | null {
  if (typeof value !== 'object' || value === null) return null
  const { name, memory_bytes: memory, driver, code } = value as Record<string, unknown>
  return {
    name: typeof name === 'string' && GPU_NAME.test(name) ? name : null,
    memory_bytes: Number.isSafeInteger(memory) && Number(memory) > 0 ? Number(memory) : null,
    driver: typeof driver === 'string' && DRIVER.test(driver) ? driver : null,
    code: Number.isSafeInteger(code) ? Number(code) : null
  }
}

export function stackFrames(error: Error): ErrorFrame[] {
  const stack = typeof error.stack === 'string' ? error.stack : ''
  const start = error.message ? stack.indexOf(error.message) : -1
  const calls = start < 0 ? stack : stack.slice(start + error.message.length)
  const frames: ErrorFrame[] = []
  for (const row of calls.split('\n')) {
    const match = /^\s+at (?:(.+?) \()?(.+?):(\d+):\d+\)?$/.exec(row)
    if (match) frames.push(frame(match[2], Number(match[3]), match[1] ?? null))
    if (frames.length === MAX_FRAMES) break
  }
  return frames
}

export function errorReport(source: ErrorSource, level: ErrorLevel, error: unknown, note: string | null = null): ErrorReport {
  const failure = error instanceof Error ? error : null
  const detail = failure as (Error & { code?: unknown; status?: unknown }) | null
  return cleanReport({
    source, level, note,
    kind: failure?.name ?? 'Error',
    code: codeOf(detail?.code) ?? codeOf(detail?.status),
    frames: failure ? stackFrames(failure) : []
  }) ?? { source, level, kind: 'Error', code: null, note: null, frames: [] }
}

export function cleanReport(value: unknown): ErrorReport | null {
  if (typeof value !== 'object' || value === null) return null
  const { source, level, kind, code, note, frames, gpu } = value as Record<string, unknown>
  if (!SOURCES.includes(source) || (level !== 'error' && level !== 'warning')) return null
  const card = source === 'engine' ? gpuOf(gpu) : null
  return {
    source: source as ErrorSource,
    level,
    kind: typeof kind === 'string' && KIND.test(kind) ? kind : 'Error',
    code: codeOf(code),
    note: typeof note === 'string' && note.length <= MAX_NOTE && !/[\\/\n]/.test(note) ? note : null,
    frames: (Array.isArray(frames) ? frames : []).slice(0, MAX_FRAMES).flatMap((item: unknown) => {
      if (typeof item !== 'object' || item === null || !('file' in item) || typeof item.file !== 'string') return []
      return [frame(item.file, 'line' in item ? item.line : null, 'call' in item ? item.call : null)]
    }),
    ...(card ? { gpu: card } : {})
  }
}

export function reportText(report: ErrorReport): string {
  const title = [`[${report.source}]`, report.level === 'error' ? '오류' : '경고', report.kind, report.code, report.note && `· ${report.note}`].filter(Boolean).join(' ')
  return [title, ...report.frames.map((item) => `  ${item.file}${item.line === null ? '' : `:${item.line}`}${item.call ? ` ${item.call}` : ''}`)].join('\n')
}
