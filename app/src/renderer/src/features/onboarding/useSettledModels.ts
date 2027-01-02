import { useCallback, useRef } from 'react'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import type { Model } from '@/lib/api'
import { useModels } from '@/lib/modelsContext'

type Settle = (models: Model[] | null) => void

export function useSettledModels(): () => Promise<Model[] | null> {
  const { models, error } = useModels()
  const latest = useLatestRef({ models, error })
  const waiting = useRef<Settle[]>([])
  useApplyEffect(() => {
    if (models || error) for (const settle of waiting.current.splice(0)) settle(models)
  }, [models, error])
  return useCallback(() => new Promise<Model[] | null>((resolve) => {
    if (latest.current.models || latest.current.error) resolve(latest.current.models)
    else waiting.current.push(resolve)
  }), [latest])
}
