import type { JobSnapshot, Variant } from '@/lib/api'
import { variantLabel } from './songLogic'

export interface OutputGroup { label: string; paths: string[] }

export function progressMessage(snapshot: JobSnapshot): string | null {
  return snapshot.status === 'running' || snapshot.status === 'queued' ? snapshot.message : null
}

export function outputGroups(snapshot: JobSnapshot, variants: Variant[]): OutputGroup[] {
  const result = snapshot.result
  if (snapshot.status === 'done' && result && typeof result === 'object' && 'variants' in result && Array.isArray(result.variants)) {
    return result.variants.flatMap((item: unknown, index: number) => {
      if (!item || typeof item !== 'object' || !('paths' in item) || !item.paths || typeof item.paths !== 'object') return []
      const paths = Object.values(item.paths).filter((path): path is string => typeof path === 'string')
      if (!paths.length) return []
      const label = 'label' in item && typeof item.label === 'string' ? item.label : variants[index] ? variantLabel(variants[index]) : `변형 ${index + 1}`
      return [{ label, paths }]
    })
  }
  if (snapshot.status === 'done') return []
  const grouped = new Map<number, string[]>()
  const other: string[] = []
  for (const [key, path] of Object.entries(snapshot.partial ?? {})) {
    if (typeof path !== 'string') continue
    const match = /^export_(\d+)_/.exec(key)
    if (!match) { other.push(path); continue }
    const index = Number(match[1])
    grouped.set(index, [...(grouped.get(index) ?? []), path])
  }
  const groups = [...grouped.entries()].sort(([left], [right]) => left - right).map(([index, paths]) => ({
    label: variants[index - 1] ? variantLabel(variants[index - 1]) : `변형 ${index}`, paths
  }))
  if (other.length) groups.push({ label: '기타 파일', paths: other })
  return groups
}

export function outputPathParts(path: string): { folder: string; name: string } {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (index < 0) return { folder: '', name: path }
  const root = index === 0 || (index === 2 && path[1] === ':')
  return { folder: path.slice(0, index + (root ? 1 : 0)), name: path.slice(index + 1) }
}

export function revealLabel(platform: 'darwin' | 'win32' | 'other'): string {
  return platform === 'win32' ? '탐색기에서 보기' : 'Finder에서 보기'
}
