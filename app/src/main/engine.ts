import { join, resolve } from 'node:path'
import { app } from 'electron'
import type { ErrorReport } from '@shared/errorReport'
import type { RuntimeChoice, RuntimeDevice, RuntimeReconfigureResult, RuntimeState, SidecarState } from '@shared/ipc'
import type { AppWindow } from './appWindow'
import { cacheRoot, dataRoot, platformdirsEnv } from './dataPaths'
import { readDevice, saveDevice } from './deviceChoice'
import { engineStateReport } from './engineErrors'
import { RuntimeManager } from './runtime'
import { packagedSidecarLaunch } from './runtimeConfig'
import { SidecarManager, type SidecarOptions } from './sidecar'
import { activeJobsRefusal } from './sidecarJobs'

const CANNOT_REBUILD = '실행 환경을 다시 구성할 수 없습니다.'

interface EngineOptions {
  window: AppWindow
  quitting: () => boolean
  record: (report: ErrorReport) => void
}

export class Engine {
  private sidecar: SidecarManager | undefined
  private stoppingSidecar: Promise<void> | undefined
  private runtime: RuntimeManager | undefined
  private operation: Promise<void> | undefined
  private reconfiguring = false
  private failureRecorded = false

  constructor(private readonly options: EngineOptions) {}

  runtimeState(): RuntimeState {
    const state: RuntimeState = this.runtime?.getState() ?? { status: 'ready', variant: 'development' }
    return state.status === 'ready' && readDevice(this.runtimeRoot()) === 'cpu' ? { ...state, device: 'cpu' } : state
  }

  variant(): string | null {
    const state = this.runtime?.getState()
    return state && 'variant' in state ? state.variant ?? null : null
  }

  sidecarState(): SidecarState | undefined {
    return this.sidecar?.getState()
  }

  async restartSidecar(): Promise<void> {
    if (!this.sidecar) throw new Error('처리 엔진을 시작할 수 없습니다.')
    await this.sidecar.restart()
  }

  async retry(choice?: RuntimeChoice): Promise<void> {
    if (!this.runtime) return
    if (this.operation) await this.operation
    if (this.options.quitting()) return
    if (this.runtime.getState().status === 'ready') {
      this.options.window.send('runtime:state', this.runtimeState())
      return
    }
    if (choice !== undefined) this.runtime.chooseVariant(choice)
    await this.start()
  }

  async cancelSetup(): Promise<void> {
    await this.runtime?.cancel()
  }

  async rebuild(): Promise<void> {
    if (this.operation) await this.operation
    if (this.options.quitting()) return
    const status = this.sidecar?.getState().status
    if (!this.runtime || this.runtime.getState().status !== 'ready' || !this.sidecar || (status !== 'failed' && status !== 'exited')) {
      throw new Error(CANNOT_REBUILD)
    }
    await this.rebuildWithSidecarStopped()
  }

  reconfigure(choice: RuntimeChoice): Promise<RuntimeReconfigureResult> {
    return this.whenIdle(async () => {
      const manager = this.runtime
      if (!manager || manager.getState().status !== 'ready') throw new Error(CANNOT_REBUILD)
      const cannotUseGpu = choice === 'gpu' ? await manager.gpuRefusal() : null
      if (cannotUseGpu) return { ok: false, reason: cannotUseGpu }
      const refusal = await activeJobsRefusal(this.sidecarState())
      if (refusal) return { ok: false, reason: refusal }
      if (this.options.quitting()) return { ok: true }
      await this.rebuildWithSidecarStopped(() => manager.chooseVariant(choice))
      return { ok: true }
    })
  }

  changeDevice(device: RuntimeDevice): Promise<RuntimeReconfigureResult> {
    return this.whenIdle(async () => {
      if (this.runtimeState().status !== 'ready' || !this.sidecar) throw new Error('처리 장치를 바꿀 수 없습니다.')
      const cannotUseGpu = device === 'auto' && this.gpuInstalled() ? await this.runtime?.gpuRefusal() : null
      if (cannotUseGpu) return { ok: false, reason: cannotUseGpu }
      const refusal = await activeJobsRefusal(this.sidecarState())
      if (refusal) return { ok: false, reason: refusal }
      if (this.options.quitting()) return { ok: true }
      await saveDevice(this.runtimeRoot(), device)
      this.options.window.send('runtime:state', this.runtimeState())
      if (!this.options.quitting()) await this.sidecar.restart()
      return { ok: true }
    })
  }

  recoverSidecar(baseUrl: string): Promise<RuntimeReconfigureResult> {
    return this.whenIdle(async () => {
      const running = () => {
        const state = this.sidecarState()
        return state?.status === 'ready' && state.baseUrl === baseUrl
      }
      if (!running()) return { ok: true }
      const refusal = await activeJobsRefusal(this.sidecarState())
      if (!running() || this.options.quitting()) return { ok: true }
      if (refusal) return { ok: false, reason: refusal }
      await this.restartSidecar()
      return { ok: true }
    })
  }

  startDevelopment(rendererUrl: string): Promise<void> {
    return this.launch({
      launch: { command: 'uv', args: ['run', 'thebooth', 'serve', '--port', '0'], cwd: resolve(app.getAppPath(), '..'), env: platformdirsEnv(process.platform, dataRoot(process.platform, process.env, app.getPath('home'))) },
      rendererUrl
    })
  }

  startPackaged(): Promise<void> {
    this.runtime = new RuntimeManager({
      platform: process.platform,
      data: dataRoot(process.platform, process.env, app.getPath('home')),
      cache: cacheRoot(process.platform, process.env, app.getPath('home')),
      resources: process.resourcesPath,
      env: process.env,
      onState: (state) => {
        if (state.status === 'failed') this.options.record({ source: 'setup', level: 'error', kind: 'RuntimeSetupFailed', code: null, note: state.message, frames: [] })
        this.options.window.send('runtime:state', this.runtimeState())
      }
    })
    return this.start()
  }

  stopAll(): Promise<PromiseSettledResult<void | undefined>[]> {
    return Promise.allSettled([this.runtime?.cancel(), this.sidecar?.stop(), this.stoppingSidecar])
  }

  private gpuInstalled(): boolean {
    const variant = this.variant()
    return variant === 'cu126' || variant === 'cu132'
  }

  private runtimeRoot(): string {
    return join(dataRoot(process.platform, process.env, app.getPath('home')), 'runtime')
  }

  private async whenIdle(change: () => Promise<RuntimeReconfigureResult>): Promise<RuntimeReconfigureResult> {
    if (this.reconfiguring) return { ok: false, reason: 'in-progress' }
    this.reconfiguring = true
    try {
      if (this.operation) await this.operation
      return this.options.quitting() ? { ok: true } : await change()
    } finally {
      this.reconfiguring = false
    }
  }

  private launch(options: Pick<SidecarOptions, 'launch' | 'rendererUrl' | 'startupTimeoutMs'>): Promise<void> {
    const engine = new SidecarManager({
      ...options,
      device: () => readDevice(this.runtimeRoot()),
      onState: (state) => { if (this.sidecar === engine) this.sidecarStateChanged(state) },
      onError: (report) => this.options.record(report)
    })
    this.sidecar = engine
    return engine.restart()
  }

  private start(force = false): Promise<void> {
    if (this.options.quitting()) return Promise.resolve()
    if (this.operation) return this.operation
    const manager = this.runtime
    const { rendererUrl } = this.options.window
    if (!manager || !rendererUrl) return Promise.resolve()
    const operation = (async () => {
      await manager.start(force)
      if (this.options.quitting() || manager.getState().status !== 'ready') return
      await this.launch({ launch: packagedSidecarLaunch(manager.paths, manager.env), rendererUrl, startupTimeoutMs: 120_000 })
    })().finally(() => { if (this.operation === operation) this.operation = undefined })
    this.operation = operation
    return operation
  }

  private sidecarStateChanged(state: SidecarState): void {
    const failure = engineStateReport(state)
    if (failure && !this.failureRecorded) this.options.record(failure)
    this.failureRecorded = failure !== null
    this.options.window.send('sidecar:state', state)
  }

  private async rebuildWithSidecarStopped(beforeStart?: () => void): Promise<void> {
    const previous = this.sidecar
    this.sidecar = undefined
    this.sidecarStateChanged({ status: 'starting' })
    if (previous) {
      const stopping = previous.stop()
      this.stoppingSidecar = stopping
      try {
        await stopping
      } catch (error) {
        if (!this.options.quitting()) {
          this.sidecar = previous
          this.sidecarStateChanged(previous.getState())
        }
        throw error
      } finally {
        if (this.stoppingSidecar === stopping) this.stoppingSidecar = undefined
      }
    }
    if (this.options.quitting()) return
    beforeStart?.()
    await this.start(true)
  }
}
