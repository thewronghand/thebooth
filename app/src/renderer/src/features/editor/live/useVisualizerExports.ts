import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import type { Api } from '@/lib/api'
import { spawnExportWorker } from './spawnExportWorker'
import { watchVisualizerExports } from './visualizerExports'

export function useVisualizerExports(api: Api | null, baseUrl: string | null, token: string | null): void {
  useAbortableEffect((signal) => {
    if (!api || !baseUrl || !token) return
    void watchVisualizerExports(api, (id) => spawnExportWorker({ baseUrl, token, id }), signal)
  }, [api, baseUrl, token])
}
