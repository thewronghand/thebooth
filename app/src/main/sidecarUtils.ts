export interface ReadyMessage {
  event: 'ready'
  port: number
}

export function parseReadyLine(line: string): ReadyMessage {
  const value: unknown = JSON.parse(line)
  if (
    typeof value !== 'object' || value === null ||
    !('event' in value) || value.event !== 'ready' ||
    !('port' in value) || typeof value.port !== 'number' ||
    !Number.isInteger(value.port) || value.port < 1 || value.port > 65535
  ) {
    throw new Error('처리 엔진의 시작 응답이 올바르지 않습니다.')
  }
  return { event: 'ready', port: value.port }
}

export function rendererOrigin(rendererUrl: string): string {
  const url = new URL(rendererUrl)
  // Node URL은 사용자 정의 스킴의 origin을 null로 계산하므로 직접 구성한다.
  if (url.protocol === 'app:' && url.host === 'thebooth' && !url.username && !url.password) {
    return 'app://thebooth'
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin === 'null') {
    throw new Error('화면의 출처가 올바르지 않습니다.')
  }
  return url.origin
}

export type TreeKillCommand =
  | { kind: 'process-group'; pid: number; signal: 'SIGKILL' }
  | { kind: 'command'; command: 'taskkill'; args: string[] }

export function treeKillCommand(platform: NodeJS.Platform, pid: number): TreeKillCommand {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('프로세스 번호가 올바르지 않습니다.')
  // 프로세스 트리 종료는 지원 대상인 macOS와 Windows만 다룬다.
  if (platform === 'darwin') return { kind: 'process-group', pid: -pid, signal: 'SIGKILL' }
  if (platform === 'win32') {
    return { kind: 'command', command: 'taskkill', args: ['/pid', String(pid), '/T', '/F'] }
  }
  throw new Error('지원하지 않는 운영체제입니다.')
}
