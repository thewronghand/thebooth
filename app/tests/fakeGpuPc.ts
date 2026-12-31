import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { RuntimeManager } from '@main/runtime'
import { runtimePaths } from '@main/runtimeConfig'
import type { RuntimeState } from '@shared/ipc'

export const MODERN = 'echo "NVIDIA GeForce RTX 3060, 8.6"'

export class FakeGpuPc {
  readonly states: RuntimeState[] = []
  readonly root: string
  readonly choicePath: string
  readonly env: NodeJS.ProcessEnv
  private readonly bin: string

  private constructor(private readonly temporary: string) {
    this.bin = join(temporary, 'bin')
    this.root = join(temporary, 'data', 'runtime')
    this.choicePath = join(this.root, 'variant-choice.json')
    this.env = { PATH: `${this.bin}:/usr/bin:/bin`, TEST_ROOT: temporary }
  }

  static async create(): Promise<FakeGpuPc> {
    const pc = new FakeGpuPc(await mkdtemp(join(tmpdir(), 'thebooth-gpu-pc-')))
    await cp(resolve('tests/fixtures/runtime_project'), join(pc.temporary, 'resources', 'python'), { recursive: true })
    await mkdir(pc.bin)
    await pc.script('uv', `if [ "$1" = --version ]; then echo "uv 0.13.7"; exit 0; fi
echo "$*" >> "$TEST_ROOT/syncs"
[ -e "$TEST_ROOT/sync-fails" ] && exit 1
[ -e "$TEST_ROOT/sync-hangs" ] && exec sleep 30
mkdir -p "$TEST_ROOT/data/runtime/venv/bin" && : > "$TEST_ROOT/data/runtime/venv/bin/thebooth"`)
    return pc
  }

  remove(): Promise<void> { return rm(this.temporary, { recursive: true, force: true }) }

  async script(name: string, body: string): Promise<void> {
    await writeFile(join(this.bin, name), `#!/bin/sh\n${body}\n`)
    await chmod(join(this.bin, name), 0o755)
  }

  gpu(cardCommand: string, driverCommand = 'echo "CUDA Version: 13.2"'): Promise<void> {
    return this.script('nvidia-smi', `echo "$*" >> "$TEST_ROOT/probes"
if [ "$1" = "--query-gpu=name,compute_cap" ] && [ "$2" = "--format=csv,noheader" ]; then ${cardCommand}; else ${driverCommand}; fi`)
  }

  removeNvidiaSmi(): Promise<void> { return rm(join(this.bin, 'nvidia-smi'), { force: true }) }

  async probes(): Promise<string[]> { return this.lines('probes') }

  async installs(): Promise<string[]> {
    return (await this.lines('syncs')).map((line) => / --extra (\S+)$/.exec(line)?.[1] ?? line)
  }

  async recordChoice(variant: string): Promise<void> {
    await writeFile(this.choicePath, JSON.stringify({ format: 1, variant }))
  }

  async recordedChoice(): Promise<unknown> {
    const text = await readFile(this.choicePath, 'utf8').catch(() => null)
    return text === null ? null : (JSON.parse(text) as { variant: unknown }).variant
  }

  changeApp(file: string): Promise<void> {
    return writeFile(join(this.temporary, 'resources', 'python', file), '# 새 버전\n')
  }

  async failInstalls(fails: boolean): Promise<void> {
    const path = join(this.temporary, 'sync-fails')
    await (fails ? writeFile(path, '') : rm(path, { force: true }))
  }

  hangInstalls(): Promise<void> { return writeFile(join(this.temporary, 'sync-hangs'), '') }

  manager(platform: NodeJS.Platform = 'win32'): RuntimeManager {
    const [data, cache, resources] = ['data', 'cache', 'resources'].map((name) => join(this.temporary, name))
    const made = new RuntimeManager({ platform, data, cache, resources, env: this.env, onState: (state) => this.states.push(state) })
    Object.assign(made.paths, runtimePaths('darwin', data, cache, resources), { uv: join(this.bin, 'uv') })
    return made
  }

  async start(force = false, choice?: 'cpu' | 'gpu'): Promise<RuntimeState> {
    const made = this.manager()
    if (choice) made.chooseVariant(choice)
    await made.start(force)
    return made.getState()
  }

  async installedWith(cardCommand: string, driverCommand?: string): Promise<RuntimeState> {
    await this.gpu(cardCommand, driverCommand)
    const state = await this.start()
    await Promise.all(['syncs', 'probes'].map((name) => rm(join(this.temporary, name), { force: true })))
    this.states.length = 0
    return state
  }

  private async lines(name: string): Promise<string[]> {
    return (await readFile(join(this.temporary, name), 'utf8').catch(() => '')).split('\n').filter(Boolean)
  }
}
