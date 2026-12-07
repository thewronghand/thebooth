import { useEffect } from 'react'
import type { ProjectCommand } from '@shared/ipc'
import { bridge } from '@/lib/bridge'
import { useLatestRef } from './useLatestRef'

export function useProjectCommands(handler: (command: ProjectCommand) => void): void {
  const latest = useLatestRef(handler)
  useEffect(() => {
    const unsubscribe = bridge().onProjectCommand((command) => latest.current(command))
    void bridge().projectReady().catch((error: unknown) => console.error('[project] 준비 신호 실패', error))
    return unsubscribe
  }, [latest])
}
