import { layoutStorage } from '@/features/editor/panelLayout'

type Numbers = Record<string, number>

export function readNumbers(key: string, storage = layoutStorage()): Numbers {
  try {
    const value: unknown = JSON.parse(storage?.getItem(key) ?? '{}')
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1])))
  } catch { return {} }
}

export function writeNumber(key: string, name: string, value: number, storage = layoutStorage()): void {
  try { storage?.setItem(key, JSON.stringify({ ...readNumbers(key, storage), [name]: value })) } catch { /* 외부 제약: localStorage는 차단·용량 초과면 예외를 던진다. */ }
}
