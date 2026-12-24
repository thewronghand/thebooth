import { execFile, spawn } from 'node:child_process'
import { access, constants, mkdir, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const ATTACH_TIMEOUT_MS = 120_000
const COPY_TIMEOUT_MS = 300_000
export const MOVE_APP_FIRST = '앱을 응용 프로그램 폴더로 옮긴 뒤 다시 시도해 주세요.'

export interface UpdateInstaller {
  blocked(): Promise<string | null>
  prepare(file: string): Promise<void>
  launch(file: string, onFailure: (error: Error) => void): void
  discard(): Promise<void>
}

export const MAC_SWAP_SCRIPT = `
pid="$1"; app="$2"; staged="$3"; previous="$4"; log="$5"
exec 2>>"$log"
tries=0
while kill -0 "$pid" 2>/dev/null; do
  tries=$((tries + 1))
  if [ "$tries" -gt 300 ]; then
    echo "앱이 끝나지 않아 교체하지 못했습니다." >&2
    exit 1
  fi
  sleep 0.2
done
rm -rf "$previous"
if mv "$app" "$previous"; then
  mv "$staged" "$app" || mv "$previous" "$app"
fi
open "$app"
[ -d "$app" ] && rm -rf "$previous"
`

function detach(command: string, args: string[], onFailure: (error: Error) => void): void {
  const child = spawn(command, args, { detached: true, stdio: 'ignore' })
  child.on('error', onFailure)
  child.unref()
}

export class MacInstaller implements UpdateInstaller {
  private readonly bundle: string
  private readonly staged: string
  private readonly previous: string
  private readonly mount: string
  private readonly log: string

  constructor(executable: string, folder: string) {
    this.bundle = resolve(executable, '../../..')
    this.staged = join(dirname(this.bundle), '.thebooth-update.app')
    this.previous = join(dirname(this.bundle), '.thebooth-previous.app')
    this.mount = join(folder, 'mount')
    this.log = join(folder, 'install.log')
  }

  async blocked(): Promise<string | null> {
    // 외부 제약: macOS는 격리 속성이 붙은 앱을 읽기 전용 임시 경로(AppTranslocation)에서 실행한다.
    if (!this.bundle.endsWith('.app') || this.bundle.includes('/AppTranslocation/')) return MOVE_APP_FIRST
    try {
      await access(dirname(this.bundle), constants.W_OK)
      return null
    } catch {
      return MOVE_APP_FIRST
    }
  }

  async prepare(file: string): Promise<void> {
    await this.discard()
    await mkdir(this.mount, { recursive: true })
    await run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-noautoopen', '-readonly', '-mountpoint', this.mount, file], { timeout: ATTACH_TIMEOUT_MS })
    try {
      await run('/usr/bin/ditto', [join(this.mount, 'thebooth.app'), this.staged], { timeout: COPY_TIMEOUT_MS })
    } finally {
      await this.unmount()
    }
    await stat(join(this.staged, 'Contents', 'MacOS', 'thebooth'))
  }

  launch(_file: string, onFailure: (error: Error) => void): void {
    detach('/bin/sh', ['-c', MAC_SWAP_SCRIPT, 'thebooth-update', String(process.pid), this.bundle, this.staged, this.previous, this.log], onFailure)
  }

  async discard(): Promise<void> {
    await this.unmount()
    // 외부 제약: Electron의 node:fs는 app.asar를 폴더로 다뤄서 앱 번들을 지우지 못한다.
    await run('/bin/rm', ['-rf', this.staged, this.previous])
  }

  private async unmount(): Promise<void> {
    await run('/usr/bin/hdiutil', ['detach', '-force', this.mount]).catch(() => {})
  }
}

export class WindowsInstaller implements UpdateInstaller {
  async blocked(): Promise<string | null> { return null }
  async prepare(): Promise<void> {}
  async discard(): Promise<void> {}

  launch(file: string, onFailure: (error: Error) => void): void {
    // 외부 제약: electron-builder NSIS 설치 파일은 --updated로 앱 종료를 기다리고, /S 무인 설치에서는 --force-run이 있어야 앱을 다시 연다.
    detach(file, ['--updated', '/S', '--force-run'], onFailure)
  }
}
