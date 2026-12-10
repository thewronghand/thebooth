import type { SelectOption } from '@thewrong/ui'
import { signedSemitones } from '@/features/songs/songLogic'

export const MAKE_KEY = 'make'

export function keyName(total: number): string {
  return total === 0 ? '원키' : signedSemitones(total)
}

export function playableKeys({ playKey, readyKeys }: { playKey: number; readyKeys: number[] }): number[] {
  return [...new Set([0, playKey, ...readyKeys])].sort((a, b) => a - b)
}

const keyLabel = (total: number) => total === 0 ? '원키' : `키 ${signedSemitones(total)}`

export function keyFailure(total: number): string {
  return `${keyLabel(total)} 만들기에 실패했습니다.`
}

export function keyProgress(total: number, made: number[]): string {
  return `${keyLabel(total)} ${made.includes(total) ? '불러오는' : '만드는'} 중`
}

export function keyOptions(keys: number[]): SelectOption[] {
  const made = keys.map((total) => ({ value: String(total), label: keyName(total) }))
  return made.length > 1 ? made : [...made, { value: MAKE_KEY, label: '키 생성하기' }]
}
