import { useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { errorMessage } from '@/lib/api'
import { timeout } from '@/lib/scheduler'
import type { MixerSession, MixerSource } from './useMixerEngine'
import type { MixerSettings, SetMixerError } from './useMixerSettings'

export function useExportLevel({ api, song, method, visible }: MixerSource, { engine, load, readyRevision, readyGuideRevision, playKey }: MixerSession, guide: MixerSettings['controls']['guide'], setError: SetMixerError) {
  const [reduction, setReduction] = useState<number | null>(null)
  const [attempt, setAttempt] = useState(0)
  useApplyEffect(() => { if (reduction !== null) engine.current?.setReduction(reduction) }, [engine, reduction, load])
  const guideDb = guide.enabled ? guide.db : -6
  const guideRevision = guide.enabled ? readyGuideRevision : null
  useAbortableEffect((signal) => {
    if (!visible || readyRevision === null) return
    const abort = new AbortController()
    timeout(() => {
      void api.previewPeak(song.id, method, guide.enabled, guideDb, abort.signal, playKey)
        .then((result) => { if (!abort.signal.aborted) { setReduction(result.reduction_db); setError('peak', null) } })
        .catch((reason: unknown) => { if (!abort.signal.aborted) { setReduction(null); setError('peak', errorMessage(reason, '내보내기 음량을 계산하지 못했습니다.')) } })
    }, 250, signal)
    signal.addEventListener('abort', () => abort.abort())
  }, [api, song.id, readyRevision, guideRevision, visible, method, guide.enabled, guideDb, attempt, playKey, setError])
  return { reduction, retry: () => setAttempt((value) => value + 1) }
}
