import { layoutStorage } from '@/features/editor/panelLayout'
import { MAX_SEMITONES, type PracticeOptions } from './engine/practiceEngine'

export const PRACTICE_KEY = 'thebooth.practice.v1'

type StorageLike = ReturnType<typeof layoutStorage>

function parseOptions(value: unknown): PracticeOptions | null {
  if (typeof value !== 'object' || value === null) return null
  const { semitones, vocals, guide } = value as Record<string, unknown>
  if (typeof semitones !== 'number' || !Number.isInteger(semitones) || Math.abs(semitones) > MAX_SEMITONES) return null
  if (typeof vocals !== 'boolean' || typeof guide !== 'boolean') return null
  return { semitones, vocals, guide }
}

function readAll(storage: StorageLike): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(storage?.getItem(PRACTICE_KEY) ?? '{}')
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
  } catch { return {} }
}

export function readPractice(songId: string, storage = layoutStorage()): PracticeOptions | null {
  return parseOptions(readAll(storage)[songId])
}

export function writePractice(songId: string, options: PracticeOptions, storage = layoutStorage()): void {
  const all = { ...readAll(storage), [songId]: options }
  try { storage?.setItem(PRACTICE_KEY, JSON.stringify(all)) } catch { /* 외부 제약: localStorage는 차단·용량 초과면 예외를 던진다. */ }
}
