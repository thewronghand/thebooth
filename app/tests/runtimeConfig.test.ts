import { describe, expect, it } from 'vitest'
import { chosenWindowsVariant, packagedSidecarLaunch, recordedReconfigurationReason, recordedWindowsVariant, runtimeEnv, runtimeFailureMessage, runtimePaths, stateMatches, syncArgs, syncArgsHash, windowsVariant } from '@main/runtimeConfig'

describe('실행 환경 설정', () => {
  const windows = runtimePaths('win32', 'C:\\Local\\thebooth', 'C:\\Local\\thebooth\\Cache', 'C:\\Program Files\\thebooth\\resources')
  const mac = runtimePaths('darwin', '/data/thebooth', '/cache/thebooth', '/app/resources')
  it('플랫폼별 폴더와 사이드카 경로를 만든다', () => {
    expect(mac).toMatchObject({ root: '/data/thebooth/runtime', project: '/data/thebooth/runtime/project', venv: '/data/thebooth/runtime/venv', python: '/data/thebooth/runtime/python', cache: '/cache/thebooth/uv', state: '/data/thebooth/runtime/state.json', executable: '/data/thebooth/runtime/venv/bin/thebooth', uv: '/app/resources/uv/uv' })
    expect(windows).toMatchObject({ executable: 'C:\\Local\\thebooth\\runtime\\venv\\Scripts\\thebooth.exe', uv: 'C:\\Program Files\\thebooth\\resources\\uv\\uv.exe', cache: 'C:\\Local\\thebooth\\Cache\\uv' })
    expect(packagedSidecarLaunch(windows, { TEST: '1' })).toEqual({ command: windows.executable, args: ['serve', '--port', '0'], cwd: windows.root, env: { TEST: '1' }, inheritEnv: false })
  })
  it('NVIDIA 드라이버의 CUDA 지원 버전으로 변형을 고른다', () => {
    for (const value of ['CUDA Version: 13.2', '| CUDA Version: 13.3 |', 'CUDA Version: 14.0']) expect(windowsVariant({ status: 'success', output: value }, 'cpu')).toBe('cu132')
    for (const value of ['CUDA Version: 13.1', 'CUDA Version: 12.9']) expect(windowsVariant({ status: 'success', output: value }, 'cu132')).toBe('cpu')
    // 드라이버 621.24(Windows 실기)의 머리글 형식
    const umd = (version: string) => `| NVIDIA-SMI 621.24                 KMD Version: 621.24        CUDA UMD Version: ${version}     |`
    expect(windowsVariant({ status: 'success', output: umd('13.5') }, 'cpu')).toBe('cu132')
    expect(windowsVariant({ status: 'success', output: umd('13.1') }, 'cu132')).toBe('cpu')
    for (const value of ['', 'CUDA Version: invalid', 'nvidia-smi not found']) {
      expect(windowsVariant({ status: 'success', output: value }, 'cu132')).toBe('cu132')
      expect(windowsVariant({ status: 'success', output: value })).toBe('cpu')
    }
    expect(windowsVariant({ status: 'missing' }, 'cu132')).toBe('cpu')
    expect(windowsVariant({ status: 'failed' }, 'cu132')).toBe('cu132')
    expect(windowsVariant({ status: 'failed' }, 'cpu')).toBe('cpu')
    expect(windowsVariant({ status: 'failed' })).toBe('cpu')
    expect(recordedWindowsVariant({ format: 1, variant: 'cu132' })).toBe('cu132')
    expect(recordedWindowsVariant({ variant: 'default' })).toBeUndefined()
    expect(recordedWindowsVariant(null)).toBeUndefined()
    expect(recordedReconfigurationReason({ format: 2, reason: 'rebuild' })).toBe('rebuild')
    expect(recordedReconfigurationReason({ format: 2, reason: 'update' })).toBe('update')
    expect(recordedReconfigurationReason({ format: 1 })).toBe('update')
    expect(recordedReconfigurationReason(null)).toBe('update')
  })
  it('외부 Python과 uv 설정을 제거하고 Windows platformdirs 경로를 고정한다', () => {
    const env = runtimeEnv({ PATH: 'C:\\bin', UV_INDEX_URL: 'bad', uv_cache_dir: 'bad', HTTP_TIMEOUT: '9999', UV_HTTP_RETRIES: '99', VIRTUAL_ENV: 'bad', PYTHONPATH: 'bad', PYTHONHOME: 'bad', CONDA_PREFIX: 'bad', WIN_PD_OVERRIDE_LOCAL_APPDATA: 'D:\\other' }, 'win32', 'C:\\Local\\thebooth', windows)
    expect(env).toEqual({ PATH: 'C:\\bin', WIN_PD_OVERRIDE_LOCAL_APPDATA: 'C:\\Local', UV_NO_CONFIG: '1', UV_PROJECT_ENVIRONMENT: windows.venv, UV_PYTHON_INSTALL_DIR: windows.python, UV_CACHE_DIR: windows.cache, UV_HTTP_TIMEOUT: '30', UV_HTTP_CONNECT_TIMEOUT: '10', UV_HTTP_RETRIES: '3' })
    expect(syncArgs(mac, 'default')).toEqual(['sync', '--frozen', '--no-dev', '--managed-python', '--python', '3.12', '--no-editable', '--project', mac.project, '--reinstall-package', 'thebooth'])
    expect(syncArgs(windows, 'cu132')).toContain('--managed-python')
    expect(syncArgs(windows, 'cu132').slice(-2)).toEqual(['--extra', 'cu132'])
    expect(syncArgs(mac, 'default', '/python', false)).not.toContain('--managed-python')
  })
  it('완료된 동일 기록만 다시 사용한다', () => {
    const args = syncArgs(mac, 'default')
    // 네트워크 환경변수는 기존 동기화 명령과 완료 기록의 해시를 바꾸지 않는다.
    expect(syncArgsHash(args)).toBe('84b32e3549432149a8ad2d9507d67d5183a71f94d4ff0b118414e48e969ccf16')
    const expected = { format: 2 as const, lockHash: 'lock', resourceHash: 'files', syncArgsHash: syncArgsHash(args), uvVersion: '0.13.7', variant: 'default' as const }
    const record = { ...expected, completedAt: '2026-11-13T00:00:00.000Z' }
    expect(stateMatches(record, expected)).toBe(true)
    expect(stateMatches({ ...record, resourceHash: 'changed' }, expected)).toBe(false)
    expect(stateMatches({ ...record, variant: 'cpu' }, expected)).toBe(false)
    expect(stateMatches({ ...record, uvVersion: 'different' }, expected)).toBe(false)
    expect(stateMatches({ ...record, lockHash: 'different' }, expected)).toBe(false)
    expect(stateMatches({ ...record, syncArgsHash: syncArgsHash([...args, '--changed']) }, expected)).toBe(false)
    expect(stateMatches({ ...record, format: 1 }, expected)).toBe(false)
    expect(stateMatches({ ...record, completedAt: 'invalid' }, expected)).toBe(false)
    expect(stateMatches(null, expected)).toBe(false)
  })
  it('실패 단계와 uv 종료 코드에 맞는 안내를 고른다', () => {
    expect(runtimeFailureMessage('uv', { missingUv: true })).toBe('처리 엔진 설치 도구(uv)를 찾지 못했습니다.')
    expect(runtimeFailureMessage('uv')).toBe('처리 엔진 설치 도구(uv)를 실행하지 못했습니다.')
    expect(runtimeFailureMessage('files')).toBe('실행 환경 파일을 준비하지 못했습니다.')
    expect(runtimeFailureMessage('reset')).toContain('기존 실행 환경을 지우지 못했습니다')
    expect(runtimeFailureMessage('install', { exitCode: 2 })).toContain('종료 코드 2')
    expect(runtimeFailureMessage('record')).toBe('실행 환경의 설치 기록을 저장하지 못했습니다.')
  })

  it('환경 설정에서 고른 실행 환경 기록이 있으면 nvidia-smi를 돌리지 않고 그것을 쓴다', async () => {
    let probed = 0
    const probe = async () => { probed += 1; return { status: 'success' as const, output: 'CUDA Version: 13.2' } }
    await expect(chosenWindowsVariant({ format: 1, variant: 'cpu' }, probe, 'cu132')).resolves.toBe('cpu')
    await expect(chosenWindowsVariant({ format: 1, variant: 'cu132' }, probe)).resolves.toBe('cu132')
    expect(probed).toBe(0)
    await expect(chosenWindowsVariant(null, probe)).resolves.toBe('cu132')
    await expect(chosenWindowsVariant({ variant: 'default' }, probe)).resolves.toBe('cu132')
    expect(probed).toBe(2)
  })
})
