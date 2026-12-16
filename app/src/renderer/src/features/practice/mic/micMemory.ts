import { layoutStorage } from '@/features/editor/panelLayout'
import { DEFAULT_MIC } from './micInput'

export const MIC_KEY = 'thebooth.mic.v1'
const LONGEST_LATENCY = 1

type StorageLike = ReturnType<typeof layoutStorage>
export interface MicMemory { device: string; latency: Readonly<Record<string, number>> }

export function readMic(storage: StorageLike = layoutStorage()): MicMemory {
  try {
    const value: unknown = JSON.parse(storage?.getItem(MIC_KEY) ?? '{}')
    const { device, latency } = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
    const entries = typeof latency === 'object' && latency !== null ? Object.entries(latency) : []
    return {
      device: typeof device === 'string' && device ? device : DEFAULT_MIC,
      latency: Object.fromEntries(entries.filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Math.abs(entry[1]) <= LONGEST_LATENCY))
    }
  } catch { return { device: DEFAULT_MIC, latency: {} } }
}

export function writeMic(memory: MicMemory, storage: StorageLike = layoutStorage()): void {
  try { storage?.setItem(MIC_KEY, JSON.stringify(memory)) } catch { /* 외부 제약: localStorage는 차단·용량 초과면 예외를 던진다. */ }
}
