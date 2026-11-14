import type { BigIntStats } from 'node:fs'
import { stat, statfs } from 'node:fs/promises'
import type { RuntimePaths } from './runtimeConfig'

const SAMPLE_INTERVAL_MS = 10_000
const STALL_AFTER_MS = 3 * 60_000
const PROGRESS_BYTES = 1024n * 1024n
const FAILURES_BEFORE_LOG = 3

function missing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

export class RuntimeVolumeActivity {
  private readonly previous = new Map<string, bigint>()
  private consecutiveFailures = 0
  private closed = false

  constructor(private readonly paths: RuntimePaths, private readonly onDiagnostic: (message: string) => void = () => {}) {}

  async sample(): Promise<boolean> {
    // 아직 없는 venv·Python은 상위 runtime 폴더의 볼륨에서 생성된다.
    let rootStat: Promise<BigIntStats> | undefined
    const locate = async (path: string, fallback: boolean) => {
      try { return { path, device: (await stat(path, { bigint: true })).dev } }
      catch (error) {
        if (!fallback || !missing(error)) throw error
        rootStat ??= stat(this.paths.root, { bigint: true })
        return { path: this.paths.root, device: (await rootStat).dev }
      }
    }
    const located = await Promise.allSettled([
      locate(this.paths.cache, false), locate(this.paths.venv, true), locate(this.paths.python, true)
    ])
    const volumes = new Map<string, string>()
    let failed = false
    for (const result of located) {
      if (result.status === 'rejected') failed = true
      else {
        // 일부 Windows 파일시스템은 장치 번호를 0으로 반환한다. 서로 다른 볼륨을 합치지 않는다.
        const key = result.value.device === 0n ? `path:${result.value.path}` : `device:${result.value.device}`
        if (!volumes.has(key)) volumes.set(key, result.value.path)
      }
    }
    const samples = await Promise.allSettled([...volumes].map(async ([key, path]) => {
      const info = await statfs(path, { bigint: true })
      if (info.bsize <= 0n || info.bavail < 0n) throw new Error('디스크 여유 공간 값이 올바르지 않습니다.')
      return { key, available: info.bsize * info.bavail }
    }))
    let progressed = false
    for (const result of samples) {
      if (result.status === 'rejected') { failed = true; continue }
      const { key, available } = result.value
      const previous = this.previous.get(key)
      // 다른 프로세스가 같은 볼륨에 쓰면 실제 정지를 놓칠 수 있다. 안내는 참고용이다.
      if (previous !== undefined && previous - available >= PROGRESS_BYTES) progressed = true
      if (previous === undefined || available > previous || previous - available >= PROGRESS_BYTES) {
        this.previous.set(key, available)
      }
    }
    this.consecutiveFailures = failed ? this.consecutiveFailures + 1 : 0
    if (!this.closed && this.consecutiveFailures === FAILURES_BEFORE_LOG) {
      this.onDiagnostic('디스크 여유 공간 확인이 계속 실패해 일부 진행을 감지하지 못할 수 있습니다.')
    }
    return progressed
  }

  close(): void { this.closed = true }
}

export class RuntimeStallDetector {
  private lastProgress = Date.now()
  private stalled = false
  private closed = false
  private sampling = false
  private readonly timer: ReturnType<typeof setInterval>

  constructor(private readonly sample: () => Promise<boolean>, private readonly onChange: (stalled: boolean) => void) {
    this.timer = setInterval(() => { void this.check() }, SAMPLE_INTERVAL_MS)
  }

  progress(): void {
    if (this.closed) return
    this.lastProgress = Date.now()
    if (this.stalled) { this.stalled = false; this.onChange(false) }
  }

  private async check(): Promise<void> {
    if (!this.sampling) {
      this.sampling = true
      let progressed = false
      try { progressed = await this.sample() } catch { /* 관찰 실패는 설치 실패가 아니다. */ }
      finally { this.sampling = false }
      if (this.closed) return
      if (progressed) this.progress()
    }
    if (!this.closed && !this.stalled && Date.now() - this.lastProgress >= STALL_AFTER_MS) {
      this.stalled = true
      this.onChange(true)
    }
  }

  close(): void {
    this.closed = true
    clearInterval(this.timer)
  }
}
