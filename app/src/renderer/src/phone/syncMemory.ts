import { layoutStorage } from '@/features/editor/panelLayout'

const SYNC_KEY = 'thebooth.phone.sync.v1'
export const SYNC_LIMIT = 1000
export const SYNC_STEP = 10

type Delays = Record<string, number>

export function clampSync(value: number): number {
  return Math.max(-SYNC_LIMIT, Math.min(SYNC_LIMIT, Math.round(value / SYNC_STEP) * SYNC_STEP))
}

function readAll(storage: ReturnType<typeof layoutStorage>): Delays {
  try {
    const value: unknown = JSON.parse(storage?.getItem(SYNC_KEY) ?? '{}')
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1])))
  } catch { return {} }
}

export function readSync(output: string, storage = layoutStorage()): number {
  const all = readAll(storage)
  return Object.hasOwn(all, output) ? clampSync(all[output]) : 0
}

export function writeSync(output: string, value: number, storage = layoutStorage()): void {
  const all = { ...readAll(storage), [output]: clampSync(value) }
  try { storage?.setItem(SYNC_KEY, JSON.stringify(all)) } catch { /* 외부 제약: localStorage는 차단·용량 초과면 예외를 던진다. */ }
}
