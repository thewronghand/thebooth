import { useEffect, useLayoutEffect, useRef } from 'react'
import type { ProjectCommand } from '@shared/ipc'
import { bridge } from '@/lib/bridge'

/**
 * 파일 메뉴·단축키·닫기 요청·외부 열기 요청을 구독한다. 구독을 건 뒤 메인에 준비 신호를 보내
 * 그 전에 들어온 열기 요청(시작 인자·Finder)을 받는다. 핸들러는 최신 것을 쓰므로 매 렌더 새 함수여도 된다.
 * 앱에서 한 곳(최상위)에서만 쓴다.
 */
export function useProjectCommands(handler: (command: ProjectCommand) => void): void {
  const latest = useRef(handler)
  // 렌더 직후(명령이 들어오기 전) 최신 핸들러로 바꾼다.
  useLayoutEffect(() => { latest.current = handler }, [handler])
  useEffect(() => {
    const unsubscribe = bridge().onProjectCommand((command) => latest.current(command))
    void bridge().projectReady().catch((error: unknown) => console.error('[project] 준비 신호 실패', error))
    return unsubscribe
  }, [])
}
