import { createHash } from 'node:crypto'
import { createReadStream, writeFileSync } from 'node:fs'
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ReleaseNotes, RuntimeReconfigureRefusal, UpdateState } from '@shared/ipc'
import type { UpdateInstaller } from './updateInstaller'
import { isNewerVersion, parseRelease, parseReleaseNotes, parseSkippedNotes, RELEASE_API, RELEASES_API, type UpdateRelease } from './updateRelease'
import { reportFailure } from '@shared/reportFailure'

const CHECK_TIMEOUT_MS = 15_000
const NOTES_TIMEOUT_MS = 5_000
const RECHECK_TIMEOUT_MS = 5_000
const DOWNLOAD_STALL_MS = 60_000
export const CHECK_FAILED = '업데이트를 확인하지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'
export const DOWNLOAD_FAILED = '업데이트 파일을 받지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'
export const DISK_FULL = '디스크 공간이 부족해요. 공간을 비운 뒤 다시 시도해 주세요.'
export const FILE_MISMATCH = '받은 파일이 릴리스 원본과 달라요. 다시 시도해 주세요.'
export const PREPARE_FAILED = '업데이트를 설치할 준비를 하지 못했어요. 다시 시도해 주세요.'
export const LAST_INSTALL_FAILED = '지난번에 새 버전을 설치하지 못했어요. 계속 안 되면 GitHub 릴리스에서 직접 받아 설치해 주세요.'
export const JOBS_RUNNING = '진행 중인 작업이 끝난 뒤 다시 시작해 주세요.'
export const JOBS_UNKNOWN = '진행 중인 작업이 있는지 확인하지 못했어요. 잠시 후 다시 시도해 주세요.'

interface UpdaterOptions {
  platform: string
  arch: string
  version: string
  folder: string
  installer: UpdateInstaller
  fetch: (url: string, init: { signal: AbortSignal; headers?: Record<string, string>; cache?: RequestCache }) => Promise<Response>
  refusal: () => Promise<RuntimeReconfigureRefusal | null>
  quit: () => void
  onState: (state: UpdateState) => void
}

class UpdateError extends Error {}

function isDiskFull(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return ('code' in error && error.code === 'ENOSPC') || ('stderr' in error && String(error.stderr).includes('No space left on device'))
}

export async function fileSha256(path: string): Promise<string | null> {
  const hash = createHash('sha256')
  try {
    for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
    return hash.digest('hex')
  } catch {
    return null
  }
}

export class Updater {
  private state: UpdateState = { status: 'idle' }
  private release: UpdateRelease | null = null
  private checking: Promise<void> | null = null
  private fileWork: Promise<void> = Promise.resolve()
  private abort = new AbortController()

  constructor(private readonly options: UpdaterOptions) {}

  getState(): UpdateState {
    return this.state
  }

  check(manual: boolean): Promise<void> {
    if (!['idle', 'latest', 'available', 'failed'].includes(this.state.status)) return this.checking ?? Promise.resolve()
    if (manual) this.setState({ status: 'checking' })
    else void this.queueFileWork(() => this.options.installer.discard())
    if (!this.checking) {
      const checking = this.runCheck().finally(() => { if (this.checking === checking) this.checking = null })
      this.checking = checking
    }
    return this.checking
  }

  async download(): Promise<void> {
    const release = this.release
    if (!release || !['available', 'failed'].includes(this.state.status)) return
    const signal = this.renewAbort()
    this.setState({ status: 'checking' })
    const offered = await this.offerNewerThan(release, signal)
    if (offered || signal.aborted) return
    this.setState({ status: 'downloading', version: release.version, progress: 0 })
    return this.queueFileWork(() => this.runDownload(release, signal))
  }

  async install(): Promise<void> {
    if (this.state.status !== 'ready') return
    const { version } = this.state
    this.setState({ status: 'installing', version })
    const refusal = await this.options.refusal()
    if (this.getState().status !== 'installing') return
    if (refusal) {
      this.setState({ status: 'ready', version, message: refusal === 'busy' ? JOBS_RUNNING : JOBS_UNKNOWN })
      return
    }
    this.options.quit()
  }

  cancelInstall(): void {
    if (this.state.status === 'installing') this.setState({ status: 'ready', version: this.state.version })
  }

  dismiss(): void {
    if (this.state.status === 'preparing' || this.state.status === 'installing') return
    if (this.state.status === 'ready') void this.queueFileWork(() => this.options.installer.discard())
    this.abort.abort()
    this.checking = null
    this.setState({ status: 'idle' })
  }

  launchPending(): void {
    if (this.state.status !== 'installing' || !this.release) return
    try {
      writeFileSync(this.attemptPath(), this.release.version)
    } catch (error) {
      reportFailure('[update] 설치 시도를 기록하지 못했습니다.', error)
    }
    try {
      this.options.installer.launch(this.filePath(this.release), (error) => reportFailure('[update] 설치를 시작하지 못했습니다.', error))
    } catch (error) {
      reportFailure('[update] 설치를 시작하지 못했습니다.', error)
    }
  }

  stop(): void {
    if (this.state.status !== 'installing') this.abort.abort()
  }

  private queueFileWork(work: () => Promise<void>): Promise<void> {
    this.fileWork = this.fileWork.then(work).catch((error: unknown) => reportFailure('[update] 업데이트 파일 처리 실패', error))
    return this.fileWork
  }

  private setState(state: UpdateState): void {
    this.state = state
    this.options.onState(state)
  }

  private renewAbort(): AbortSignal {
    this.abort.abort()
    this.abort = new AbortController()
    return this.abort.signal
  }

  private filePath(release: UpdateRelease): string {
    return join(this.options.folder, release.name)
  }

  private attemptPath(): string {
    return join(this.options.folder, 'attempted-version')
  }

  private async takeFailedAttempt(version: string): Promise<boolean> {
    const attempted = await readFile(this.attemptPath(), 'utf8').catch(() => null)
    if (attempted !== version) return false
    await rm(this.attemptPath(), { force: true })
    return true
  }

  private async runCheck(): Promise<void> {
    const signal = this.renewAbort()
    const { version } = this.options
    try {
      const { latest, release } = await this.fetchLatest(signal, CHECK_TIMEOUT_MS)
      if (signal.aborted) return
      if (isNewerVersion(release.version, version)) {
        const attemptFailed = await this.takeFailedAttempt(release.version)
        if (signal.aborted) return
        if (!attemptFailed) return await this.offer(latest, release, signal)
        this.release = release
        this.setState({ status: 'failed', message: LAST_INSTALL_FAILED, retry: 'download' })
        return
      }
      this.release = null
      if (this.state.status === 'checking') this.setState({ status: 'latest', version, notes: parseReleaseNotes(latest).filter((notes) => notes.version === version) })
      void this.queueFileWork(() => this.removeFiles())
    } catch (error) {
      if (signal.aborted) return
      reportFailure('[update] 새 버전 확인 실패', error)
      if (this.state.status === 'checking') {
        this.release = null
        this.setState({ status: 'failed', message: CHECK_FAILED, retry: 'check' })
      }
    }
  }

  private async fetchLatest(signal: AbortSignal, timeout: number): Promise<{ latest: unknown; release: UpdateRelease }> {
    const latest = await this.fetchJson(RELEASE_API, signal, timeout)
    return { latest, release: parseRelease(latest, this.options.platform, this.options.arch) }
  }

  private async offer(latest: unknown, release: UpdateRelease, signal: AbortSignal): Promise<void> {
    const skipped = await this.skippedNotes(release.version, signal)
    if (signal.aborted) return
    this.release = release
    this.setState({ status: 'available', version: release.version, current: this.options.version, notes: [...parseReleaseNotes(latest), ...skipped] })
  }

  private async offerNewerThan(known: UpdateRelease, signal: AbortSignal): Promise<boolean> {
    try {
      const { latest, release } = await this.fetchLatest(signal, RECHECK_TIMEOUT_MS)
      if (signal.aborted || !isNewerVersion(release.version, known.version)) return false
      await this.offer(latest, release, signal)
      return true
    } catch (error) {
      if (!signal.aborted) reportFailure('[update] 받기 전 최신 버전 확인 실패', error)
      return false
    }
  }

  private async fetchJson(url: string, signal: AbortSignal, timeout: number): Promise<unknown> {
    const response = await this.options.fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-cache'
    })
    if (!response.ok) throw new Error(`릴리스 조회 응답 ${response.status}`)
    return response.json()
  }

  private async skippedNotes(latest: string, signal: AbortSignal): Promise<ReleaseNotes[]> {
    try {
      return parseSkippedNotes(await this.fetchJson(RELEASES_API, signal, NOTES_TIMEOUT_MS), this.options.version, latest)
    } catch (error) {
      if (!signal.aborted) reportFailure('[update] 건너뛴 버전의 바뀐 점을 읽지 못했습니다.', error)
      return []
    }
  }

  private async runDownload(release: UpdateRelease, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return
    const { installer } = this.options
    const { version } = release
    try {
      const blocked = await installer.blocked()
      if (blocked) throw new UpdateError(blocked)
      const file = this.filePath(release)
      if (await fileSha256(file) !== release.sha256) await this.fetchFile(release, file, signal)
      if (signal.aborted) return
      this.setState({ status: 'preparing', version })
      try {
        await installer.prepare(file)
      } catch (error) {
        await installer.discard().catch((reason: unknown) => reportFailure('[update] 준비하던 앱 정리 실패', reason))
        if (isDiskFull(error)) throw error
        throw new UpdateError(PREPARE_FAILED, { cause: error })
      }
      if (signal.aborted) {
        await installer.discard()
        return
      }
      this.setState({ status: 'ready', version })
      await this.install()
    } catch (error) {
      if (signal.aborted) return
      reportFailure('[update] 업데이트 준비 실패', error)
      const message = isDiskFull(error) ? DISK_FULL : error instanceof UpdateError ? error.message : DOWNLOAD_FAILED
      this.setState({ status: 'failed', message, retry: 'download' })
    }
  }

  private async fetchFile(release: UpdateRelease, file: string, signal: AbortSignal): Promise<void> {
    await this.removeFiles()
    await mkdir(this.options.folder, { recursive: true })
    const stalled = new AbortController()
    const timer = setTimeout(() => stalled.abort(new Error('내려받기가 멈췄습니다.')), DOWNLOAD_STALL_MS)
    const partial = `${file}.part`
    try {
      const response = await this.options.fetch(release.url, { signal: AbortSignal.any([signal, stalled.signal]) })
      if (!response.ok || !response.body) throw new Error(`내려받기 응답 ${response.status}`)
      const hash = createHash('sha256')
      const output = await open(partial, 'w')
      let received = 0
      let percent = 0
      try {
        const reader = response.body.getReader()
        for (let part = await reader.read(); !part.done; part = await reader.read()) {
          const chunk = part.value
          timer.refresh()
          received += chunk.byteLength
          if (received > release.size) throw new UpdateError(FILE_MISMATCH)
          hash.update(chunk)
          await output.writeFile(chunk)
          const next = Math.floor(received / release.size * 100)
          if (next !== percent && !signal.aborted) {
            percent = next
            this.setState({ status: 'downloading', version: release.version, progress: received / release.size })
          }
        }
      } finally {
        await output.close()
      }
      if (hash.digest('hex') !== release.sha256) throw new UpdateError(FILE_MISMATCH)
      await rename(partial, file)
    } finally {
      clearTimeout(timer)
      stalled.abort()
      await rm(partial, { force: true })
    }
  }

  private async removeFiles(): Promise<void> {
    await this.options.installer.discard()
    await rm(this.options.folder, { recursive: true, force: true })
  }
}
