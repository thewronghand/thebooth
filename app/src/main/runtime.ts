import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import type { RuntimeDevice, RuntimeState, RuntimeVariant } from '@shared/ipc'
import { readDevice, saveDevice } from './deviceChoice'
import { findUnsupportedGpu } from './gpuSupport'
import { killTree } from './processTree'
import { chosenWindowsVariant, gpuInstallMatches, keptWindowsVariant, recordedReconfigurationReason, recordedWindowsVariant, runtimeEnv, runtimeFailureMessage, runtimePaths, stateMatches, syncArgs, syncArgsHash, type NvidiaProbe, type RuntimeFailurePhase, type RuntimeFingerprint, type RuntimePaths } from './runtimeConfig'
import { RuntimeStallDetector, RuntimeVolumeActivity } from './runtimeProgress'
import { readRecord, writeRecord } from './runtimeRecords'

const execFileAsync = promisify(execFile)
// 외부 제약: Windows는 프로세스 종료 직후에도 파일 핸들·백신 검사로 잠시 EBUSY·EPERM을 낸다.
const REMOVE_OPTIONS = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 } as const

class UvSyncExitError extends Error {
  constructor(readonly exitCode: number | null) {
    super(`uv sync 종료 코드: ${exitCode ?? 'signal'}`)
  }
}

interface WindowsChoice {
  variant: 'cpu' | 'cu132'
  unsupportedGpu?: string
  movedToCpu?: string
  device?: RuntimeDevice
}

interface RuntimeOptions {
  platform: NodeJS.Platform
  data: string
  cache: string
  resources: string
  env: NodeJS.ProcessEnv
  onState?: (state: RuntimeState) => void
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

async function cleanupProjectTemps(root: string): Promise<void> {
  const entries = await readdir(root).catch((): string[] => [])
  await Promise.allSettled(entries.filter((entry) => entry.startsWith('.project-')).map((entry) => rm(join(root, entry), { recursive: true, force: true })))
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
  private unsupportedGpu?: string
  private phase: RuntimeFailurePhase = 'files'
  private rebuildRequested = false
  private pendingChoice?: 'cpu' | 'cu132'

  constructor(private readonly options: RuntimeOptions) {
    this.paths = runtimePaths(options.platform, options.data, options.cache, options.resources)
    if (options.uvPath) this.paths.uv = options.uvPath
    this.env = runtimeEnv(options.env, options.platform, options.data, this.paths)
  }

  getState(): RuntimeState { return this.state }

  chooseVariant(variant: RuntimeVariant): void {
    this.pendingChoice = variant === 'cpu' || variant === 'cu132' ? variant : undefined
  }

  async findUnsupportedGpu(signal?: AbortSignal): Promise<string | null> {
    return this.options.platform === 'win32' ? findUnsupportedGpu(this.env, signal) : null
  }

  get processId(): number | undefined { return this.child?.pid }

  start(force = false): Promise<void> {
    if (this.operation) return this.operation
    if (force) this.rebuildRequested = true
    const controller = new AbortController()
    this.controller = controller
    this.logs = []
    this.variant = undefined
    this.unsupportedGpu = undefined
    this.phase = 'files'
    const startedAt = Date.now()
    this.setState({ status: 'checking', startedAt })
    const operation = this.prepare(startedAt, controller.signal, this.rebuildRequested).then(() => {
      this.rebuildRequested = false
    }).catch((error: unknown) => {
      if (controller.signal.aborted) this.setState({ status: 'cancelled', variant: this.variant, unsupportedGpu: this.unsupportedGpu })
      else {
        const detail = error instanceof Error ? error.message : String(error)
        this.addLog(detail)
        const missingUv = (error as NodeJS.ErrnoException | null)?.code === 'ENOENT' && this.phase === 'uv'
        const exitCode = error instanceof UvSyncExitError ? error.exitCode : undefined
        this.setState({ status: 'failed', message: runtimeFailureMessage(this.phase, { missingUv, exitCode }), logs: [...this.logs], variant: this.variant, unsupportedGpu: this.unsupportedGpu })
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
      await writeRecord(choicePath, { format: 1, variant: pendingChoice })
      if (pendingChoice === 'cu132') await saveDevice(this.paths.root, 'auto')
      this.pendingChoice = undefined
      signal.throwIfAborted()
    }
    if (force && (!hasPending || recordedReconfigurationReason(pending.value) !== 'rebuild')) {
      this.phase = 'record'
      await writeRecord(pendingPath, { format: 2, reason, variant: previousVariant })
      hasPending = true
      signal.throwIfAborted()
    }
    this.phase = 'uv'
    const version = await execFileAsync(this.paths.uv, ['--version'], { env: this.env, timeout: 5_000, signal, windowsHide: true })
    signal.throwIfAborted()
    const uvVersion = /^uv\s+(\S+)/.exec(version.stdout)?.[1]
    if (!uvVersion) throw new Error('uv 버전을 확인할 수 없습니다.')
    this.variant = 'default'
    let choice: WindowsChoice | undefined
    this.phase = 'files'
    const executableExists = await stat(this.paths.executable).then((info) => info.isFile(), (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false
      throw error
    })
    const lockHash = await fileHash(join(source, 'uv.lock'))
    if (this.options.platform === 'win32') {
      choice = await this.chooseWindowsVariant(choicePath, previousVariant, reason !== 'rebuild' && executableExists && gpuInstallMatches(previous.value, lockHash), signal)
      this.variant = choice.variant
      this.unsupportedGpu = choice.unsupportedGpu
    }
    const args = syncArgs(this.paths, this.variant, this.options.python, this.options.managedPython !== false)
    const fingerprint: RuntimeFingerprint = {
      format: 2, lockHash,
      resourceHash: await resourceHash(source), syncArgsHash: syncArgsHash(args), uvVersion, variant: this.variant
    }
    signal.throwIfAborted()
    if (!force && !hasPending && stateMatches(previous.value, fingerprint) && executableExists) {
      await this.finish(this.variant, choice, signal)
      return
    }
    await cleanupProjectTemps(this.paths.root)
    signal.throwIfAborted()
    if (reason !== 'initial' && !hasPending) {
      this.phase = 'record'
      await writeRecord(pendingPath, { format: 2, reason, variant: previousVariant }, signal)
    }
    this.phase = 'files'
    await rm(this.paths.state, { force: true })
    signal.throwIfAborted()
    if (reason === 'rebuild') {
      this.phase = 'reset'
      this.setState({ status: 'syncing', stage: 'resetting', startedAt, variant: this.variant, unsupportedGpu: this.unsupportedGpu, reason, logs: [] })
      await rm(this.paths.venv, REMOVE_OPTIONS)
      signal.throwIfAborted()
      await rm(this.paths.python, REMOVE_OPTIONS)
      signal.throwIfAborted()
    }
    this.phase = 'files'
    this.setState({ status: 'syncing', stage: 'copying', startedAt, variant: this.variant, unsupportedGpu: this.unsupportedGpu, reason, logs: [] })
    await replaceProject(source, this.paths, signal)
    signal.throwIfAborted()
    this.setState({ status: 'syncing', stage: 'installing', startedAt, variant: this.variant, unsupportedGpu: this.unsupportedGpu, reason, logs: [...this.logs] })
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
    await this.finish(this.variant, choice, signal)
  }

  private async finish(variant: RuntimeVariant, choice: WindowsChoice | undefined, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (choice?.device && choice.device !== readDevice(this.paths.root)) {
      this.phase = 'record'
      await saveDevice(this.paths.root, choice.device)
    }
    this.setState({ status: 'ready', variant, movedToCpu: choice?.movedToCpu })
  }

  private async chooseWindowsVariant(choicePath: string, previous: 'cpu' | 'cu132' | undefined, keepGpuInstall: boolean, signal: AbortSignal): Promise<WindowsChoice> {
    const choice = (await readRecord(choicePath)).value
    const device = readDevice(this.paths.root)
    const chosen = recordedWindowsVariant(choice)
    const unsupportedGpu = chosen === 'cpu' ? null : await this.findUnsupportedGpu(signal)
    if (unsupportedGpu !== null) {
      if (chosen) await rm(choicePath, { force: true })
      if (!keepGpuInstall) return { variant: 'cpu', unsupportedGpu, device: 'auto' }
      return device === 'auto' ? { variant: 'cu132', movedToCpu: unsupportedGpu, device: 'cpu' } : { variant: 'cu132' }
    }
    const variant = await chosenWindowsVariant(keptWindowsVariant(choice, previous, device), () => this.probeNvidia(signal), previous)
    return { variant }
  }

  private async probeNvidia(signal: AbortSignal): Promise<NvidiaProbe> {
    try {
      const nvidia = await execFileAsync('nvidia-smi', [], { env: this.env, timeout: 5_000, signal, windowsHide: true })
      return { status: 'success', output: nvidia.stdout }
    } catch (error) {
      signal.throwIfAborted()
      return { status: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'failed' }
    }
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
