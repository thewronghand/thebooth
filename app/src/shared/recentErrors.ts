import { reportText, type ErrorReport } from './errorReport'

const MAX_REPEATS = 5
const MAX_KEPT = 10

export function fingerprint({ source, kind, code, note, frames, gpu }: ErrorReport): string {
  return JSON.stringify([source, kind, code, note, frames[0] ?? null, gpu?.code ?? null])
}

export class RecentErrors {
  private readonly repeats = new Map<string, number>()
  private readonly entries: string[] = []

  add(report: ErrorReport): string | null {
    const key = fingerprint(report)
    const count = (this.repeats.get(key) ?? 0) + 1
    this.repeats.set(key, count)
    if (count > MAX_REPEATS) return null
    const entry = `${new Date().toISOString()} ${reportText(report)}`
    this.entries.push(entry)
    if (this.entries.length > MAX_KEPT) this.entries.shift()
    return entry
  }

  newestFirst(): string[] {
    return [...this.entries].reverse()
  }

  copyText(system: string): string {
    return [system, ...(this.entries.length > 0 ? this.entries : ['기록된 오류 없음'])].join('\n\n')
  }
}
