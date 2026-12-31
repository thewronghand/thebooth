import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

interface Version { major: number; minor: number }

// 외부 제약: CUDA 13.2용 torch 2.15.0 빌드는 연산 버전(compute capability) 7.5 이상만 지원한다.
const MODERN_COMPUTE: Version = { major: 7, minor: 5 }
// 외부 제약: CUDA 12.6용 torch 2.14.1 빌드는 연산 버전 5.0 이상만 지원한다.
const LEGACY_COMPUTE: Version = { major: 5, minor: 0 }
const MODERN_CUDA: Version = { major: 13, minor: 2 }
const LEGACY_CUDA: Version = { major: 12, minor: 6 }

export type GpuCard = { kind: 'modern' } | { kind: 'unknown' } | { kind: 'legacy' | 'unsupported'; name: string }
export type GpuDriver = 'missing' | 'unknown' | { cu126: boolean; cu132: boolean }

function atLeast(version: Version, minimum: Version): boolean {
  return version.major > minimum.major || (version.major === minimum.major && version.minor >= minimum.minor)
}

export function readGpuCard(output: string): GpuCard {
  let best: Version & { name: string } | null = null
  let unreadable = false
  for (const line of output.trim().split(/\r?\n/)) {
    const match = /^(.*\S)\s*,\s*(\d+)\.(\d+)$/.exec(line.trim())
    if (!match) { unreadable = true; continue }
    const card = { name: match[1], major: Number(match[2]), minor: Number(match[3]) }
    if (!best || !atLeast(best, card)) best = card
  }
  if (best && atLeast(best, MODERN_COMPUTE)) return { kind: 'modern' }
  if (!best || unreadable) return { kind: 'unknown' }
  return { kind: atLeast(best, LEGACY_COMPUTE) ? 'legacy' : 'unsupported', name: best.name }
}

export function readGpuDriver(output: string): GpuDriver {
  // 외부 제약: nvidia-smi는 드라이버 621부터 머리글을 "CUDA Version" 대신 "CUDA UMD Version"으로 표기한다.
  const match = /CUDA (?:UMD )?Version:\s*(\d+)\.(\d+)/i.exec(output)
  if (!match) return 'unknown'
  const version = { major: Number(match[1]), minor: Number(match[2]) }
  return { cu126: atLeast(version, LEGACY_CUDA), cu132: atLeast(version, MODERN_CUDA) }
}

async function nvidiaSmi(args: string[], env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<string> {
  const { stdout } = await execFileAsync('nvidia-smi', args, { env, timeout: 5_000, signal, windowsHide: true })
  return stdout
}

export async function findGpuCard(env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<GpuCard> {
  try {
    return readGpuCard(await nvidiaSmi(['--query-gpu=name,compute_cap', '--format=csv,noheader'], env, signal))
  } catch {
    signal?.throwIfAborted()
    return { kind: 'unknown' }
  }
}

export async function findGpuDriver(env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<GpuDriver> {
  try {
    return readGpuDriver(await nvidiaSmi([], env, signal))
  } catch (error) {
    signal?.throwIfAborted()
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unknown'
  }
}
