import { spawnSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { writeFailureLogPath } from '@main/dataPaths'
import { FOLDER_MISSING, WRITE_BLOCKED_CODE, writeBlockedMessage } from '@shared/writeAccess'

const SIDECAR_VALUES = `
import json, sys
from pathlib import Path
from thebooth import paths, write_access
try:
    write_access.probe(Path(sys.argv[1]))
    missing = None
except ValueError as error:
    missing = str(error)
print(json.dumps({
    "code": write_access.CODE,
    "windows": write_access.message("win32"),
    "other": write_access.message("darwin"),
    "missing": missing,
    "logPath": str(paths.log_dir() / write_access.LOG_NAME),
}))
`

type SidecarValues = { code: string; windows: string; other: string; missing: string | null; logPath: string }

function sidecarValues(env: NodeJS.ProcessEnv): SidecarValues {
  const missingFolder = join(tmpdir(), 'thebooth-parity-missing-folder')
  const run = spawnSync('uv', ['run', 'python', '-c', SIDECAR_VALUES, missingFolder], { cwd: resolve('..'), env, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(run.stderr)
  return JSON.parse(run.stdout) as SidecarValues
}

function withoutXdgDataHome(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.XDG_DATA_HOME
  return env
}

describe('메인과 사이드카가 같이 쓰는 값', () => {
  it('쓰기 차단 코드와 안내 문구가 같다', () => {
    const sidecar = sidecarValues(withoutXdgDataHome())
    expect(sidecar.code).toBe(WRITE_BLOCKED_CODE)
    expect(sidecar.windows).toBe(writeBlockedMessage('win32'))
    expect(sidecar.other).toBe(writeBlockedMessage('darwin'))
    expect(sidecar.missing).toBe(FOLDER_MISSING)
  })

  it('쓰기 실패 기록 파일 경로가 같다', () => {
    const plain = withoutXdgDataHome()
    expect(sidecarValues(plain).logPath).toBe(writeFailureLogPath(process.platform, plain, homedir()))
    const isolated = { ...plain, XDG_DATA_HOME: join(tmpdir(), 'thebooth-parity-xdg') }
    expect(sidecarValues(isolated).logPath).toBe(writeFailureLogPath(process.platform, isolated, homedir()))
  })
})
