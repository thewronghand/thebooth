import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
// 외부 제약: CUDA 13.2용 torch 2.15.0 빌드는 연산 버전(compute capability) 7.5 이상만 지원한다.
const MINIMUM_COMPUTE = { major: 7, minor: 5 } as const

export function unsupportedGpuName(output: string): string | null {
  let name: string | null = null
  for (const line of output.trim().split(/\r?\n/)) {
    const match = /^(.*\S)\s*,\s*(\d+)\.(\d+)$/.exec(line.trim())
    if (!match) return null
    const major = Number(match[2]); const minor = Number(match[3])
    if (major > MINIMUM_COMPUTE.major || (major === MINIMUM_COMPUTE.major && minor >= MINIMUM_COMPUTE.minor)) return null
    name ??= match[1]
  }
  return name
}

export async function findUnsupportedGpu(env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('nvidia-smi', ['--query-gpu=name,compute_cap', '--format=csv,noheader'], { env, timeout: 5_000, signal, windowsHide: true })
    return unsupportedGpuName(stdout)
  } catch {
    signal?.throwIfAborted()
    return null
  }
}
