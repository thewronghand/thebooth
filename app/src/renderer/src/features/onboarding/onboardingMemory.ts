import { layoutStorage } from '@/features/editor/panelLayout'

export const ONBOARDING_KEY = 'thebooth.onboarding.models.v1'
export const ONBOARDING_MODELS = ['ffmpeg', 'htdemucs', 'whisper-large-v3'] as const
export type OnboardingModel = typeof ONBOARDING_MODELS[number]
export const ALIGNER = 'whisper-large-v3' satisfies OnboardingModel

type StorageLike = ReturnType<typeof layoutStorage>

export function readPending(storage: StorageLike = layoutStorage()): OnboardingModel[] {
  try {
    const value: unknown = JSON.parse(storage?.getItem(ONBOARDING_KEY) ?? '[]')
    return Array.isArray(value) ? ONBOARDING_MODELS.filter((name) => value.includes(name)) : []
  } catch { return [] }
}

export function writePending(pending: readonly OnboardingModel[], storage: StorageLike = layoutStorage()): void {
  try {
    if (pending.length === 0) storage?.removeItem(ONBOARDING_KEY)
    else storage?.setItem(ONBOARDING_KEY, JSON.stringify(pending))
  } catch { /* 외부 제약: localStorage는 차단·용량 초과면 예외를 던진다. */ }
}
