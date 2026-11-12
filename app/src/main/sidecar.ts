import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline'
import type { SidecarState } from '@shared/ipc'
import { parseReadyLine, rendererOrigin, treeKillCommand } from './sidecarUtils'

// 개발 환경의 첫 uv 동기화가 길면 이 제한을 넘을 수 있다.
const STARTUP_TIMEOUT_MS = 60_000

interface SidecarOptions {
  cwd: string
  rendererUrl: string
  onState?: (state: SidecarState) => void
  env?: NodeJS.ProcessEnv
  startupTimeoutMs?: number
  shutdownTimeoutMs?: number
}

interface ExitInfo {
  code: number | null
  signal: NodeJS.Signals | null
}

interface SidecarRun {
  child: ChildProcessWithoutNullStreams
  token: string
  stderrTail: string[]
  baseUrl?: string
  intentional: boolean
  failure?: string
  spawnError?: string
  unexpected?: ExitInfo
  timer?: ReturnType<typeof setTimeout>
  finished: Promise<ExitInfo>
  stopping?: Promise<void>
}

async function waitForExit(finished: Promise<ExitInfo>, timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      finished.then(() => true),
      new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs) })
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function killTree(pid: number): Promise<void> {
  const command = treeKillCommand(process.platform, pid)
  if (command.kind === 'process-group') {
    try {
      process.kill(command.pid, command.signal)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
    }
    return
  }
  const killer = spawn(command.command, command.args, { stdio: 'ignore', windowsHide: true })
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      killer.kill()
      reject(new Error('프로세스 트리 종료 시간이 초과되었습니다.'))
    }, 3_000)
    killer.once('error', (error) => { clearTimeout(timer); reject(error) })
    killer.once('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error('프로세스 트리 종료에 실패했습니다.'))
    })
  })
}

export class SidecarManager {
  private state: SidecarState = { status: 'starting' }
  private current?: SidecarRun
  private operation: Promise<void> = Promise.resolve()
  private readonly origin: string

  constructor(private readonly options: SidecarOptions) {
    this.origin = rendererOrigin(options.rendererUrl)
  }

  getState(): SidecarState {
    return this.state
  }

  get processId(): number | undefined {
    return this.current?.child.pid
  }

  restart(): Promise<void> {
    return this.enqueue(async () => {
      this.setState({ status: 'starting' })
      if (this.current) await this.stopRun(this.current)
      this.launch()
    })
  }

  stop(): Promise<void> {
    return this.enqueue(async () => {
      if (this.current) await this.stopRun(this.current)
    })
  }

  private enqueue(action: () => Promise<void>): Promise<void> {
    const operation = this.operation.then(action)
    this.operation = operation.catch(() => {})
    return operation
  }

  private setState(state: SidecarState): void {
    this.state = state
    this.options.onState?.(state)
  }

  private launch(): void {
    const token = randomBytes(32).toString('hex')
    const child = spawn('uv', ['run', 'thebooth', 'serve', '--port', '0'], {
      cwd: this.options.cwd,
      env: { ...process.env, ...this.options.env, THEBOOTH_TOKEN: token, THEBOOTH_ALLOWED_ORIGINS: this.origin },
      stdio: ['pipe', 'pipe', 'pipe'],
      // 지원 대상은 macOS와 Windows이며 macOS에서만 별도 프로세스 그룹을 만든다.
      detached: process.platform === 'darwin',
      windowsHide: true
    })
    let resolveFinished: (info: ExitInfo) => void = () => {}
    const finished = new Promise<ExitInfo>((resolve) => { resolveFinished = resolve })
    const run: SidecarRun = { child, token, stderrTail: [], intentional: false, finished }
    this.current = run
    child.once('error', (error) => { run.spawnError = error.message })
    child.once('exit', (code, signal) => {
      if (run.intentional || this.current !== run) return
      if (!run.baseUrl) {
        this.fail(run, '처리 엔진이 준비되기 전에 종료되었습니다.')
        return
      }
      run.unexpected = { code, signal }
      this.setState({ status: 'exited', code, signal, stderrTail: [...run.stderrTail] })
      void this.stopRun(run).catch((error: unknown) => console.error('[sidecar] 종료 실패', error))
    })
    child.once('close', (code, signal) => {
      clearTimeout(run.timer)
      resolveFinished({ code, signal })
      if (this.current !== run) return
      this.current = undefined
      if (run.intentional && this.state.status === 'starting') return
      if (run.failure) {
        this.setState({ status: 'failed', message: run.failure, stderrTail: [...run.stderrTail] })
      } else if (run.unexpected) {
        this.setState({ status: 'exited', ...run.unexpected, stderrTail: [...run.stderrTail] })
      } else if (!run.intentional) {
        this.setState(run.baseUrl
          ? { status: 'exited', code, signal, stderrTail: [...run.stderrTail] }
          : { status: 'failed', message: run.spawnError ? `처리 엔진 실행 실패: ${run.spawnError}` : '처리 엔진이 준비되기 전에 종료되었습니다.', stderrTail: [...run.stderrTail] })
      }
    })
    createInterface({ input: child.stderr }).on('line', (line) => {
      console.error(`[sidecar stderr] ${line}`)
      run.stderrTail.push(line)
      if (run.stderrTail.length > 40) run.stderrTail.shift()
    })
    let firstLine = true
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (!firstLine) {
        console.log(`[sidecar stdout] ${line}`)
        return
      }
      firstLine = false
      if (run.intentional) return
      try {
        const ready = parseReadyLine(line)
        clearTimeout(run.timer)
        run.baseUrl = `http://127.0.0.1:${ready.port}`
        console.log(`[sidecar] ready: ${run.baseUrl}`)
        this.setState({ status: 'ready', baseUrl: run.baseUrl, token })
      } catch {
        this.fail(run, '처리 엔진의 시작 응답이 올바르지 않습니다.')
      }
    })
    run.timer = setTimeout(() => this.fail(run, '처리 엔진 시작 시간이 초과되었습니다.'), this.options.startupTimeoutMs ?? STARTUP_TIMEOUT_MS)
  }

  private fail(run: SidecarRun, message: string): void {
    if (run.intentional || this.current !== run) return
    run.failure = message
    this.setState({ status: 'failed', message, stderrTail: [...run.stderrTail] })
    void this.stopRun(run).catch((error: unknown) => console.error('[sidecar] 종료 실패', error))
  }

  private stopRun(run: SidecarRun): Promise<void> {
    if (run.stopping) return run.stopping
    run.intentional = true
    clearTimeout(run.timer)
    run.stopping = (async () => {
      if (run.baseUrl) {
        try {
          await fetch(`${run.baseUrl}/shutdown`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${run.token}` },
            signal: AbortSignal.timeout(2_000)
          })
        } catch {
          // 응답이 없어도 종료 대기 후 프로세스 트리를 정리한다.
        }
      } else {
        run.child.stdin.end()
      }
      if (await waitForExit(run.finished, this.options.shutdownTimeoutMs ?? 8_000)) return
      if (run.child.pid !== undefined) {
        try {
          await killTree(run.child.pid)
        } catch (error) {
          if (!await waitForExit(run.finished, 100)) throw error
        }
      }
      if (!await waitForExit(run.finished, 3_000)) throw new Error('처리 엔진이 종료되지 않았습니다.')
    })().catch(async (error: unknown) => {
      if (run.child.pid !== undefined && !await waitForExit(run.finished, 100)) {
        try {
          await killTree(run.child.pid)
        } catch {
          // 강제 종료에도 실패하면 실패 상태를 남기고 다음 재시작은 허용한다.
        }
      }
      // 정리가 실패한 이전 프로세스도 앱 종료로 stdin이 닫히면 EOF 감시가 종료를 요청한다.
      if (this.current === run) this.current = undefined
      if (!this.current) {
        this.setState({ status: 'failed', message: '처리 엔진을 종료하지 못했습니다.', stderrTail: [...run.stderrTail] })
      }
      throw error
    })
    return run.stopping
  }
}
