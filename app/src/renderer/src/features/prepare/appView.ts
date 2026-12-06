import type { RuntimeState, SidecarState } from '@shared/ipc'

/**
 * 실행 환경이 준비되지 않았으면(첫 실행 구성·재구성·실패) 실행 환경 준비 화면만 보인다 — 처리 엔진이 없어
 * 모달로 대신할 수 없는 필수 흐름이다. 준비되면 시작 화면(또는 편집기)을 보이고, 환경 설정은 모달로 연다.
 */
export function appView(runtime: RuntimeState) {
  const ready = runtime.status === 'ready'
  return {
    showRuntime: !ready,
    showEngine: ready,
    showSongs: ready
  }
}

export function canRebuildRuntime(runtime: RuntimeState, sidecar: SidecarState): boolean {
  return runtime.status === 'ready' && runtime.variant !== 'development' &&
    (sidecar.status === 'failed' || sidecar.status === 'exited')
}
