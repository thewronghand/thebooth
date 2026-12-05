import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import type { RuntimeState, RuntimeVariant } from '@shared/ipc'
import { killTree } from './processTree'
import { chosenWindowsVariant, recordedReconfigurationReason, recordedWindowsVariant, runtimeEnv, runtimeFailureMessage, runtimePaths, stateMatches, syncArgs, syncArgsHash, type NvidiaProbe, type RuntimeFailurePhase, type RuntimeFingerprint, type RuntimePaths } from './runtimeConfig'
import { RuntimeStallDetector, RuntimeVolumeActivity } from './runtimeProgress'

const execFileAsync = promisify(execFile)
// Windows는 프로세스 종료 직후에도 파일 핸들·백신 검사로 잠시 EBUSY·EPERM이 날 수 있어 몇 번 다시 시도한다.
const REMOVE_OPTIONS = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 } as const

class UvSyncExitError extends Error {
  constructor(readonly exitCode: number | null) {
    super(`uv sync 종료 코드: ${exitCode ?? 'signal'}`)
  }
}

interface RuntimeOptions {
  platform: NodeJS.Platform
  data: string
  cache: string
  resources: string
  env: NodeJS.ProcessEnv
  onState?: (state: RuntimeState) => void
  // 테스트에서는 설치된 3.12 인터프리터를 명시해 Python 다운로드를 피한다.
  uvPath?: string
  python?: string
  managedPython?: boolean
}

async function fileHash(path: string): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex')
}

async function resourceHash(root: string): Promise<string> {
  const hash = createHash('sha256')
  async function visit(folder: string): Promise<void> {
    const entries = await readdir(folder, { withFileTypes: true })
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    for (const entry of entries) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) await visit(path)
      else if (entry.isFile()) {
        const data = await readFile(path)
        hash.update(relative(root, path).replaceAll('\\', '/')).update('\0').update(String(data.length)).update('\0').update(data)
      } else throw new Error('앱의 Python 리소스에 지원하지 않는 파일이 있습니다.')
    }
  }
  await visit(root)
  return hash.digest('hex')
}

async function readRecord(path: string): Promise<{ exists: boolean; value: unknown }> {
  try {
    const raw = await readFile(path, 'utf8')
    try { return { exists: true, value: JSON.parse(raw) as unknown } }
    catch { return { exists: true, value: null } }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { exists: false, value: null }
    throw error
  }
}

async function writeRecord(path: string, value: unknown, signal: AbortSignal): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
    signal.throwIfAborted()
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

async function cleanupProjectTemps(root: string): Promise<void> {
  try {
    const entries = await readdir(root)
    await Promise.all(entries.filter((entry) => entry.startsWith('.project-')).map(async (entry) => {
      try { await rm(join(root, entry), { recursive: true, force: true }) } catch { /* 정리에 실패해도 동기화한다. */ }
    }))
  } catch { /* 정리에 실패해도 동기화한다. */ }
}

async function replaceProject(source: string, paths: RuntimePaths, signal: AbortSignal): Promise<void> {
  const temporary = await mkdtemp(join(paths.root, '.project-'))
  const old = join(paths.root, `.project-old-${randomUUID()}`)
  let movedOld = false
  let installed = false
  try {
    await cp(source, temporary, { recursive: true })
    signal.throwIfAborted()
    try {
      await rename(paths.project, old)
      movedOld = true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    try {
      await rename(temporary, paths.project)
      installed = true
    } catch (error) {
      if (movedOld) await rename(old, paths.project)
      movedOld = false
      throw error
    }
  } finally {
    await rm(temporary, { recursive: true, force: true })
    if (movedOld && installed) await rm(old, { recursive: true, force: true })
  }
}

export class RuntimeManager {
  readonly paths: RuntimePaths
  readonly env: NodeJS.ProcessEnv
  private state: RuntimeState = { status: 'checking', startedAt: Date.now() }
  private operation?: Promise<void>
  private controller?: AbortController
  private child?: ChildProcessWithoutNullStreams
  private logs: string[] = []
  private variant?: RuntimeVariant
  private phase: RuntimeFailurePhase = 'files'
  private rebuildRequested = false
  /** 다음 구성에서 기록할 실행 환경 선택(환경 설정의 [적용]·실행 환경 준비 화면의 [다시 시도]). 기록한 뒤 비운다. */
  private pendingChoice?: 'cpu' | 'cu132'

  constructor(private readonly options: RuntimeOptions) {
    this.paths = runtimePaths(options.platform, options.data, options.cache, options.resources)
    if (options.uvPath) this.paths.uv = options.uvPath
    this.env = runtimeEnv(options.env, options.platform, options.data, this.paths)
  }

  getState(): RuntimeState { return this.state }

  /**
   * 다음 start에서 쓸 실행 환경을 고른다. 구성 전에 runtime/variant-choice.json에 기록하고,
   * 그 뒤로는 Windows nvidia-smi 자동 판정 대신 이 값을 쓴다. 'default'(macOS)는 고를 것이 없어 기록하지 않는다.
   * 제약: 한 번 기록하면 앱 안에서 자동 판정으로 되돌릴 수 없다(variant-choice.json을 지워야 한다). 다른 값을 고를 수만 있다.
   */
  chooseVariant(variant: RuntimeVariant): void {
    this.pendingChoice = variant === 'cpu' || variant === 'cu132' ? variant : undefined
  }
  get processId(): number | undefined { return this.child?.pid }

  start(force = false): Promise<void> {
    if (this.operation) return this.operation
    if (force) this.rebuildRequested = true
    const controller = new AbortController()
    this.controller = controller
    this.logs = []
    this.variant = undefined
    this.phase = 'files'
    const startedAt = Date.now()
    this.setState({ status: 'checking', startedAt })
    const operation = this.prepare(startedAt, controller.signal, this.rebuildRequested).then(() => {
      this.rebuildRequested = false
    }).catch((error: unknown) => {
      if (controller.signal.aborted) this.setState({ status: 'cancelled', variant: this.variant })
      else {
        const detail = error instanceof Error ? error.message : String(error)
        this.addLog(detail)
        const missingUv = (error as NodeJS.ErrnoException | null)?.code === 'ENOENT' && this.phase === 'uv'
        const exitCode = error instanceof UvSyncExitError ? error.exitCode : undefined
        this.setState({ status: 'failed', message: runtimeFailureMessage(this.phase, { missingUv, exitCode }), logs: [...this.logs], variant: this.variant })
      }
    }).finally(() => {
      if (this.operation === operation) this.operation = undefined
      if (this.controller === controller) this.controller = undefined
    })
    this.operation = operation
    return operation
  }

  async cancel(): Promise<void> {
    const operation = this.operation
    if (!operation) return
    this.controller?.abort()
    const child = this.child
    if (child?.pid !== undefined && child.exitCode === null && child.signalCode === null) {
      try { await killTree(child.pid) }
      catch (error) {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL')
          await operation
          throw error
        }
      }
    }
    await operation
  }

  private setState(state: RuntimeState): void {
    this.state = state
    this.options.onState?.(state)
  }

  private addLog(line: string): void {
    for (const part of line.split(/\r?\n/)) {
      if (!part.trim()) continue
      this.logs.push(part.slice(-2000))
      if (this.logs.length > 20) this.logs.shift()
    }
    if (this.state.status === 'syncing') this.setState({ ...this.state, logs: [...this.logs] })
  }

  private async prepare(startedAt: number, signal: AbortSignal, force: boolean): Promise<void> {
    const source = join(this.options.resources, 'python')
    await mkdir(this.paths.root, { recursive: true })
    await mkdir(this.paths.cache, { recursive: true })
    const pendingPath = join(this.paths.root, '.runtime-update.json')
    const previous = await readRecord(this.paths.state)
    const pending = await readRecord(pendingPath)
    const previousVariant = recordedWindowsVariant(previous.value) ?? recordedWindowsVariant(pending.value)
    const reason = force ? 'rebuild' : pending.exists ? recordedReconfigurationReason(pending.value)
      : previous.exists ? 'update' : 'initial'
    let hasPending = pending.exists
    const choicePath = join(this.paths.root, 'variant-choice.json')
    const pendingChoice = this.pendingChoice
    if (pendingChoice) {
      this.phase = 'record'
      await writeRecord(choicePath, { format: 1, variant: pendingChoice }, new AbortController().signal)
      this.pendingChoice = undefined
      signal.throwIfAborted()
    }
    const choice = await readRecord(choicePath)
    // 강제 재구성이 확인 단계에서 중단되더라도 다음 시도에서 기존 환경을 재사용하지 않는다.
    if (force && (!hasPending || recordedReconfigurationReason(pending.value) !== 'rebuild')) {
      this.phase = 'record'
      await writeRecord(pendingPath, { format: 2, reason, variant: previousVariant }, new AbortController().signal)
      hasPending = true
      signal.throwIfAborted()
    }
    this.phase = 'uv'
    const version = await execFileAsync(this.paths.uv, ['--version'], { env: this.env, timeout: 5_000, signal, windowsHide: true })
    signal.throwIfAborted()
    const uvVersion = /^uv\s+(\S+)/.exec(version.stdout)?.[1]
    if (!uvVersion) throw new Error('uv 버전을 확인할 수 없습니다.')
    this.variant = 'default'
    this.phase = 'files'
    if (this.options.platform === 'win32') {
      this.variant = await chosenWindowsVariant(choice.value, async (): Promise<NvidiaProbe> => {
        try {
          const nvidia = await execFileAsync('nvidia-smi', [], { env: this.env, timeout: 5_000, signal, windowsHide: true })
          return { status: 'success', output: nvidia.stdout }
        } catch (error) {
          signal.throwIfAborted()
          return { status: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'failed' }
        }
      }, previousVariant)
    }
    const args = syncArgs(this.paths, this.variant, this.options.python, this.options.managedPython !== false)
    const fingerprint: RuntimeFingerprint = {
      format: 2, lockHash: await fileHash(join(source, 'uv.lock')),
      resourceHash: await resourceHash(source), syncArgsHash: syncArgsHash(args), uvVersion, variant: this.variant
    }
    signal.throwIfAborted()
    const executableExists = await stat(this.paths.executable).then((info) => info.isFile(), (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false
      throw error
    })
    if (!force && !hasPending && stateMatches(previous.value, fingerprint) && executableExists) {
      signal.throwIfAborted()
      this.setState({ status: 'ready', variant: this.variant })
      return
    }
    await cleanupProjectTemps(this.paths.root)
    signal.throwIfAborted()
    if (reason !== 'initial' && !hasPending) {
      this.phase = 'record'
      await writeRecord(pendingPath, { format: 2, reason, variant: previousVariant }, signal)
    }
    // 중단된 재구성을 기존 성공 기록으로 오인하지 않는다.
    this.phase = 'files'
    await rm(this.paths.state, { force: true })
    signal.throwIfAborted()
    if (reason === 'rebuild') {
      this.phase = 'reset'
      this.setState({ status: 'syncing', stage: 'resetting', startedAt, variant: this.variant, reason, logs: [] })
      await rm(this.paths.venv, REMOVE_OPTIONS)
      signal.throwIfAborted()
      await rm(this.paths.python, REMOVE_OPTIONS)
      signal.throwIfAborted()
    }
    this.phase = 'files'
    this.setState({ status: 'syncing', stage: 'copying', startedAt, variant: this.variant, reason, logs: [] })
    await replaceProject(source, this.paths, signal)
    signal.throwIfAborted()
    this.setState({ status: 'syncing', stage: 'installing', startedAt, variant: this.variant, reason, logs: [...this.logs] })
    this.phase = 'install'
    await this.sync(args, signal)
    signal.throwIfAborted()
    let installed = false
    try {
      installed = (await stat(this.paths.executable)).isFile()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (!installed) throw new Error('설치된 thebooth 실행 파일이 없습니다.')
    this.phase = 'record'
    await writeRecord(this.paths.state, { ...fingerprint, completedAt: new Date().toISOString() }, signal)
    await rm(pendingPath, { force: true })
    signal.throwIfAborted()
    this.setState({ status: 'ready', variant: this.variant })
  }

  private async sync(args: string[], signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const volume = new RuntimeVolumeActivity(this.paths, (message) => {
      if (!signal.aborted && this.state.status === 'syncing' && this.state.stage === 'installing') this.addLog(message)
    })
    const detector = new RuntimeStallDetector(() => volume.sample(), (stalled) => {
      if (!signal.aborted && this.state.status === 'syncing' && this.state.stage === 'installing') {
        this.setState({ ...this.state, stalled })
      }
    })
    const onLine = (line: string) => {
      if (line.trim()) detector.progress()
      this.addLog(line)
    }
    let child: ChildProcessWithoutNullStreams | undefined
    try {
      child = spawn(this.paths.uv, args, {
        cwd: this.paths.root,
        env: this.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform === 'darwin',
        windowsHide: true
      })
      this.child = child
      child.stdin.end()
      createInterface({ input: child.stdout }).on('line', onLine)
      createInterface({ input: child.stderr }).on('line', onLine)
      const running = child
      await new Promise<void>((resolve, reject) => {
        running.once('error', (error) => { this.phase = 'uv'; reject(error) })
        running.once('close', (code) => code === 0 ? resolve() : reject(new UvSyncExitError(code)))
      })
    } finally {
      detector.close()
      volume.close()
      if (this.child === child) this.child = undefined
    }
  }
}
