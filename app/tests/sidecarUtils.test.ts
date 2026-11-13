import { describe, expect, it } from 'vitest'
import { parseReadyLine, rendererOrigin, treeKillCommand } from '@main/sidecarUtils'

describe('사이드카 시작 응답', () => {
  it('첫 준비 줄에서 포트를 읽는다', () => {
    expect(parseReadyLine('{"event":"ready","port":48123,"version":"0.1.0"}')).toEqual({ event: 'ready', port: 48123 })
  })
  it('잘못된 JSON이나 포트를 거부한다', () => {
    expect(() => parseReadyLine('invalid')).toThrow()
    expect(() => parseReadyLine('{"event":"ready","port":0}')).toThrow()
    expect(() => parseReadyLine('{"event":"ready","port":"1234"}')).toThrow()
  })
  it('다른 이벤트를 거부한다', () => {
    expect(() => parseReadyLine('{"event":"starting","port":48123}')).toThrow()
  })
})

describe('사이드카 실행 설정', () => {
  it('렌더러 URL에서 정확한 출처를 계산한다', () => {
    expect(rendererOrigin('http://127.0.0.1:5173/page?x=1')).toBe('http://127.0.0.1:5173')
    expect(rendererOrigin('app://thebooth/index.html')).toBe('app://thebooth')
    expect(() => rendererOrigin('file:///index.html')).toThrow()
    expect(() => rendererOrigin('app://other/index.html')).toThrow()
    expect(() => rendererOrigin('app://thebooth:123/index.html')).toThrow()
    expect(() => rendererOrigin('app://user@thebooth/index.html')).toThrow()
    expect(() => rendererOrigin('data:text/html,hello')).toThrow()
  })
  it('운영체제에 맞는 프로세스 트리 종료 명령을 고른다', () => {
    expect(treeKillCommand('darwin', 123)).toEqual({ kind: 'process-group', pid: -123, signal: 'SIGKILL' })
    expect(treeKillCommand('win32', 123)).toEqual({ kind: 'command', command: 'taskkill', args: ['/pid', '123', '/T', '/F'] })
    expect(() => treeKillCommand('darwin', 0)).toThrow()
  })
})
