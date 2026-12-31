import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { ErrorReport, ErrorSharing } from '@shared/errorReport'
import { fingerprint, RecentErrors } from '@shared/recentErrors'
import { appendLog } from './logFile'
import type { SendReport } from './sentry'

const MAX_SENT = 20

interface ErrorReporterOptions {
  logPath: string
  settingsPath: string
  system: () => string
  send: SendReport | null
  onSharing: (sharing: ErrorSharing) => void
}

interface Answer { consent: ErrorSharing['consent']; renewing: boolean }

async function readAnswer(path: string): Promise<Answer> {
  const value: unknown = await readFile(path, 'utf8').then((text) => JSON.parse(text) as unknown).catch(() => null)
  if (typeof value !== 'object' || value === null || !('consent' in value)) return { consent: null, renewing: false }
  if (value.consent === 'on' && !('gpu_info' in value && value.gpu_info === true)) return { consent: null, renewing: true }
  return { consent: value.consent === 'on' || value.consent === 'off' ? value.consent : null, renewing: false }
}

async function writeConsent(path: string, consent: 'on' | 'off'): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}-${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(consent === 'on' ? { consent, gpu_info: true } : { consent }, null, 2) + '\n')
  await rename(temporary, path)
}

export class ErrorReporter {
  private readonly recent = new RecentErrors()
  private readonly shared = new Set<string>()
  private waiting: ErrorReport[] = []
  private sent = 0
  private consent: ErrorSharing['consent'] = null
  private renewing = false
  private work: Promise<void>

  constructor(private readonly options: ErrorReporterOptions) {
    this.work = readAnswer(options.settingsPath).then(({ consent, renewing }) => { this.consent = consent; this.renewing = renewing })
  }

  record(report: ErrorReport): void {
    if (report.level === 'error') this.enqueue(() => this.share(fingerprint(report), report))
    const entry = this.recent.add(report)
    if (entry !== null) this.enqueue(() => appendLog(this.options.logPath, `${entry}\n`))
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
    return this.recent.newestFirst()
  }

  async copyText(): Promise<string> {
    await this.work
    return this.recent.copyText(this.options.system())
  }

  private current(): ErrorSharing {
    const available = this.options.send !== null
    return { available, consent: this.consent, asking: available && this.consent === null ? this.question() : null }
  }

  private question(): ErrorSharing['asking'] {
    if (this.renewing) return 'renew'
    return this.waiting.length > 0 ? 'first' : null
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
