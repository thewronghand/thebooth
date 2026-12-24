import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { reportText, type ErrorReport, type ErrorSharing } from '@shared/errorReport'
import { appendLog } from './logFile'
import type { SendReport } from './sentry'

const MAX_REPEATS = 5
const MAX_SENT = 20
const MAX_COPIED = 10

interface ErrorReporterOptions {
  logPath: string
  settingsPath: string
  system: () => string
  send: SendReport | null
  onSharing: (sharing: ErrorSharing) => void
}

async function readConsent(path: string): Promise<ErrorSharing['consent']> {
  const value: unknown = await readFile(path, 'utf8').then((text) => JSON.parse(text) as unknown).catch(() => null)
  if (typeof value !== 'object' || value === null) return null
  return 'consent' in value && (value.consent === 'on' || value.consent === 'off') ? value.consent : null
}

async function writeConsent(path: string, consent: ErrorSharing['consent']): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}-${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify({ consent }, null, 2) + '\n')
  await rename(temporary, path)
}

function fingerprint({ source, kind, code, note, frames }: ErrorReport): string {
  return JSON.stringify([source, kind, code, note, frames[0] ?? null])
}

export class ErrorReporter {
  private readonly repeats = new Map<string, number>()
  private readonly recent: { at: string; report: ErrorReport }[] = []
  private readonly shared = new Set<string>()
  private waiting: ErrorReport[] = []
  private sent = 0
  private consent: ErrorSharing['consent'] = null
  private work: Promise<void>

  constructor(private readonly options: ErrorReporterOptions) {
    this.work = readConsent(options.settingsPath).then((consent) => { this.consent = consent })
  }

  record(report: ErrorReport): void {
    const key = fingerprint(report)
    const count = (this.repeats.get(key) ?? 0) + 1
    this.repeats.set(key, count)
    if (report.level === 'error') this.enqueue(() => this.share(key, report))
    if (count > MAX_REPEATS) return
    const at = new Date().toISOString()
    this.recent.push({ at, report })
    if (this.recent.length > MAX_COPIED) this.recent.shift()
    this.enqueue(() => appendLog(this.options.logPath, `${at} ${reportText(report)}\n`))
  }

  async sharing(): Promise<ErrorSharing> {
    await this.work
    return this.current()
  }

  async setConsent(on: boolean): Promise<ErrorSharing> {
    let failure: unknown = null
    this.enqueue(async () => {
      const consent = on ? 'on' : 'off'
      try { await writeConsent(this.options.settingsPath, consent) } catch (error) { failure = error; return }
      this.consent = consent
      const waiting = this.waiting
      this.waiting = []
      if (on) for (const report of waiting) this.send(report)
      else this.shared.clear()
      this.options.onSharing(this.current())
    })
    await this.work
    if (failure !== null) throw failure
    return this.current()
  }

  async flush(): Promise<void> {
    await this.work
  }

  async newestFirst(): Promise<string[]> {
    await this.work
    return this.entries().reverse()
  }

  async copyText(): Promise<string> {
    await this.work
    const entries = this.entries()
    return [this.options.system(), ...(entries.length > 0 ? entries : ['기록된 오류 없음'])].join('\n\n')
  }

  private entries(): string[] {
    return this.recent.map(({ at, report }) => `${at} ${reportText(report)}`)
  }

  private current(): ErrorSharing {
    const available = this.options.send !== null
    return { available, consent: this.consent, asking: available && this.consent === null && this.waiting.length > 0 }
  }

  private async share(key: string, report: ErrorReport): Promise<void> {
    if (!this.options.send || this.consent === 'off' || this.shared.has(key)) return
    this.shared.add(key)
    if (this.consent === 'on') { this.send(report); return }
    if (this.waiting.length < MAX_SENT) this.waiting.push(report)
    this.options.onSharing(this.current())
  }

  private send(report: ErrorReport): void {
    if (this.sent >= MAX_SENT) return
    this.sent += 1
    this.options.send?.(report)
  }

  private enqueue(task: () => Promise<void>): void {
    this.work = this.work.then(task).catch((error: unknown) => console.error('[errors] 오류 기록 실패', error))
  }
}
