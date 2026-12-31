import type { VocalNote } from '@/lib/api'

export const PRACTICE_FILE_MESSAGES = {
  other: '폰용 연습 파일이 아닙니다.',
  incomplete: '파일이 끝까지 복사되지 않았습니다. 다시 복사해 주세요.',
  broken: '파일이 손상되었습니다. PC에서 다시 저장해 주세요.',
  newer: '더 새로운 버전의 thebooth에서 만든 파일입니다. 앱을 업데이트해 주세요.'
} as const
export type PracticeFileProblem = keyof typeof PRACTICE_FILE_MESSAGES

export class PracticeFileError extends Error {
  constructor(readonly problem: PracticeFileProblem, options?: ErrorOptions) {
    super(PRACTICE_FILE_MESSAGES[problem], options)
    this.name = 'PracticeFileError'
  }
}

export type Bytes = Uint8Array<ArrayBuffer>
export type Fields = Record<string, unknown>
export const broken = (): PracticeFileError => new PracticeFileError('broken')

export function fields(value: unknown): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw broken()
  return value as Fields
}
export function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw broken()
  return value
}
export function text(value: unknown): string {
  if (typeof value !== 'string') throw broken()
  return value
}
export function number(value: unknown, min = -Infinity, max = Infinity): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw broken()
  return value
}
export function whole(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(value)) throw broken()
  return number(value, min, max)
}
export function matched(value: unknown, pattern: RegExp): string {
  if (!pattern.test(text(value))) throw broken()
  return text(value)
}
export function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  const found = allowed.find((item) => item === value)
  if (found === undefined) throw broken()
  return found
}
export function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') throw broken()
  return value
}
export function box(value: unknown): [number, number, number, number] {
  const [left, top, right, bottom, ...rest] = list(value).map((item) => number(item))
  if (bottom === undefined || rest.length) throw broken()
  return [left, top, right, bottom]
}
export function note(value: unknown): VocalNote {
  const [start, end, midi, ...rest] = list(value).map((item) => number(item, 0))
  if (midi === undefined || rest.length || end < start) throw broken()
  return [start, end, midi]
}
const IMAGE_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
export interface PracticeMedia { kind: 'image' | 'video'; data: Bytes; type: string }
export function media(value: unknown, file: (name: unknown) => Bytes): PracticeMedia {
  const { kind: written, file: name } = fields(value)
  const kind = oneOf(written, ['image', 'video'] as const)
  const extension = text(name).split('.').at(-1) ?? ''
  const type = kind === 'video' ? 'video/mp4' : IMAGE_TYPES[extension]
  if (!type) throw broken()
  return { kind, data: file(name), type }
}
export function json(data: Bytes): unknown {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)) }
  catch (cause) { throw new PracticeFileError('broken', { cause }) }
}
