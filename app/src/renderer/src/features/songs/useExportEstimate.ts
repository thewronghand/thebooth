import { useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import type { Api, ExportRequest } from '@/lib/api'
import { timeout } from '@/lib/scheduler'

const SETTLE_MS = 200

export function estimateLabel(seconds: number): string {
  const step = seconds <= 60 ? 5 : seconds <= 600 ? 10 : 60
  const total = Math.max(step, Math.ceil(seconds / step) * step)
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `약 ${[minutes > 0 && `${minutes}분`, rest > 0 && `${rest}초`].filter(Boolean).join(' ')}`
}

export function useExportEstimate(api: Api | undefined, songId: string, request: ExportRequest | null, proxy: string | null): string | null {
  const body = request && JSON.stringify(request)
  const question = JSON.stringify([songId, body, proxy])
  const [answered, setAnswered] = useState<{ question: string; seconds: number | null } | null>(null)
  useAbortableEffect((signal) => {
    if (!api || body === null) return
    timeout(() => {
      api.estimateExport(songId, JSON.parse(body) as ExportRequest, signal)
        .then((answer) => answer.seconds, () => null)
        .then((next) => { if (!signal.aborted) setAnswered({ question, seconds: next }) })
    }, SETTLE_MS, signal)
  }, [api, songId, body, question])
  const seconds = answered?.question === question ? answered.seconds : null
  return body === null || seconds === null ? null : estimateLabel(seconds)
}
