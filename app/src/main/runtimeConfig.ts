import { createHash } from 'node:crypto'
import { posix, win32 } from 'node:path'
import type { RuntimeDevice, RuntimeVariant } from '@shared/ipc'
import { platformdirsEnv } from './dataPaths'

export interface RuntimePaths {
  root: string
  project: string
  venv: string
  python: string
  cache: string
  state: string
  executable: string
  uv: string
}

export function runtimePaths(platform: NodeJS.Platform, data: string, cache: string, resources: string): RuntimePaths {
  const path = platform === 'win32' ? win32 : posix
  const root = path.join(data, 'runtime')
  const venv = path.join(root, 'venv')
  return {
    root, venv,
    project: path.join(root, 'project'),
    python: path.join(root, 'python'),
    cache: path.join(cache, 'uv'),
    state: path.join(root, 'state.json'),
    executable: platform === 'win32' ? path.join(venv, 'Scripts', 'thebooth.exe') : path.join(venv, 'bin', 'thebooth'),
    uv: path.join(resources, 'uv', platform === 'win32' ? 'uv.exe' : 'uv')
  }
}

export type NvidiaProbe =
  | { status: 'missing' }
  | { status: 'failed' }
  | { status: 'success'; output: string }

export function windowsVariant(probe: NvidiaProbe, previous?: 'cpu' | 'cu132'): 'cpu' | 'cu132' {
  if (probe.status === 'missing') return 'cpu'
  if (probe.status === 'failed') return previous ?? 'cpu'
  // 외부 제약: nvidia-smi는 드라이버 621부터 머리글을 "CUDA Version" 대신 "CUDA UMD Version"으로 표기한다.
  const match = /CUDA (?:UMD )?Version:\s*(\d+)\.(\d+)/i.exec(probe.output)
  if (!match) return previous ?? 'cpu'
  const major = Number(match[1]); const minor = Number(match[2])
  return major > 13 || (major === 13 && minor >= 2) ? 'cu132' : 'cpu'
}

export function recordedWindowsVariant(value: unknown): 'cpu' | 'cu132' | undefined {
  if (typeof value !== 'object' || value === null || !('variant' in value)) return undefined
  return value.variant === 'cpu' || value.variant === 'cu132' ? value.variant : undefined
}

export function gpuInstallMatches(state: unknown, lockHash: string): boolean {
  return recordedWindowsVariant(state) === 'cu132' && (state as Record<string, unknown>).lockHash === lockHash
}

export function keptWindowsVariant(choice: unknown, previous: 'cpu' | 'cu132' | undefined, device: RuntimeDevice): unknown {
  if (recordedWindowsVariant(choice)) return choice
  return device === 'cpu' && previous === 'cu132' ? { variant: previous } : null
}

export function chosenWindowsVariant(choice: unknown, probe: () => Promise<NvidiaProbe>, previous?: 'cpu' | 'cu132'): Promise<'cpu' | 'cu132'> {
  const chosen = recordedWindowsVariant(choice)
  return chosen ? Promise.resolve(chosen) : probe().then((result) => windowsVariant(result, previous))
}

export function recordedReconfigurationReason(value: unknown): 'update' | 'rebuild' {
  return typeof value === 'object' && value !== null && 'reason' in value && value.reason === 'rebuild'
    ? 'rebuild' : 'update'
}

const BUNDLED_UV_HTTP_DEFAULTS = { UV_HTTP_TIMEOUT: '30', UV_HTTP_CONNECT_TIMEOUT: '10', UV_HTTP_RETRIES: '3' } as const

export function runtimeEnv(base: NodeJS.ProcessEnv, platform: NodeJS.Platform, data: string, paths: RuntimePaths): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(base)) {
    const upper = key.toUpperCase()
    if (upper.startsWith('UV_') || ['HTTP_TIMEOUT', 'VIRTUAL_ENV', 'PYTHONPATH', 'PYTHONHOME', 'CONDA_PREFIX'].includes(upper) ||
      (platform === 'win32' && upper === 'WIN_PD_OVERRIDE_LOCAL_APPDATA')) continue
    env[key] = value
  }
  return {
    ...env,
    ...platformdirsEnv(platform, data),
    UV_NO_CONFIG: '1',
    UV_PROJECT_ENVIRONMENT: paths.venv,
    UV_PYTHON_INSTALL_DIR: paths.python,
    UV_CACHE_DIR: paths.cache,
    ...BUNDLED_UV_HTTP_DEFAULTS
  }
}

export function syncArgs(paths: RuntimePaths, variant: RuntimeVariant, python = '3.12', managed = true): string[] {
  const args = ['sync', '--frozen', '--no-dev']
  if (managed) args.push('--managed-python')
  // 외부 제약: uv는 로컬 패키지를 버전이 아니라 cache-keys(기본값에 pyproject.toml 포함) 변경으로 다시 빌드하므로, 소스(.py)만 바뀌면 다시 빌드하지 않는다.
  args.push('--python', python, '--no-editable', '--project', paths.project, '--reinstall-package', 'thebooth')
  if (variant !== 'default') args.push('--extra', variant)
  return args
}

export function packagedSidecarLaunch(paths: RuntimePaths, env: NodeJS.ProcessEnv) {
  return { command: paths.executable, args: ['serve', '--port', '0'], cwd: paths.root, env, inheritEnv: false }
}

export function syncArgsHash(args: string[]): string {
  return createHash('sha256').update(JSON.stringify(args)).digest('hex')
}

export type RuntimeFailurePhase = 'uv' | 'files' | 'reset' | 'install' | 'record'

export function runtimeFailureMessage(phase: RuntimeFailurePhase, options: { missingUv?: boolean; exitCode?: number | null } = {}): string {
  if (phase === 'uv') {
    return options.missingUv ? '처리 엔진 설치 도구(uv)를 찾지 못했습니다.' : '처리 엔진 설치 도구(uv)를 실행하지 못했습니다.'
  }
  if (phase === 'files') return '실행 환경 파일을 준비하지 못했습니다.'
  if (phase === 'reset') return '기존 실행 환경을 지우지 못했습니다. 열려 있는 프로그램을 닫고 다시 시도해 주세요.'
  if (phase === 'record') return '실행 환경의 설치 기록을 저장하지 못했습니다.'
  return options.exitCode != null
    ? `패키지 설치에 실패했습니다(종료 코드 ${options.exitCode}). 네트워크 연결을 확인하고 다시 시도해 주세요.`
    : '패키지 설치에 실패했습니다. 자세한 기록을 확인하고 다시 시도해 주세요.'
}

export interface RuntimeFingerprint {
  format: 2
  lockHash: string
  resourceHash: string
  syncArgsHash: string
  uvVersion: string
  variant: RuntimeVariant
}

export function stateMatches(value: unknown, expected: RuntimeFingerprint): boolean {
  if (typeof value !== 'object' || value === null) return false
  const state = value as Record<string, unknown>
  return state.format === expected.format && state.lockHash === expected.lockHash &&
    state.resourceHash === expected.resourceHash && state.syncArgsHash === expected.syncArgsHash && state.uvVersion === expected.uvVersion &&
    state.variant === expected.variant && typeof state.completedAt === 'string' &&
    !Number.isNaN(Date.parse(state.completedAt))
}
