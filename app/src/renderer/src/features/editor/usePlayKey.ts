import { useState } from 'react'
import { totalSemitones } from '@/features/songs/songLogic'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { errorMessage, type Variant } from '@/lib/api'
import { keyFailure } from './keyLogic'
import type { TrackName } from './mixerEngine'
import type { KeyJob, MixerSession, MixerSource } from './useMixerEngine'
import type { MixerSettings, SetMixerError } from './useMixerSettings'

const ORIGINAL_KEY: Variant = { key: 0, gender: null }

export function usePlayKey({ api, song, method, visible }: MixerSource, mix: MixerSession, { controls, key, gender, keepKey }: MixerSettings, guideLoading: boolean, setError: SetMixerError) {
  const { engine, session, load, preview, readyRevision, readyGuideRevision, playKey, playKeyRef, keyJob, setKeyJob, keyRequestRef, switchKey, finishKeyJob } = mix
  const [lastJob, setLastJob] = useState<KeyJob | null>(null)
  const [readyKeys, setReadyKeys] = useState<number[]>([])
  const [keysAttempt, setKeysAttempt] = useState(0)
  const [autoSession, setAutoSession] = useState<object | null>(null)
  const latest = useLatestRef({ controls, readyGuideRevision, keepKey })
  useAbortableEffect((signal) => {
    if (!visible || load !== 'ready') return
    void Promise.resolve().then(() => api.playbackKeys(song.id, method, signal))
      .then((result) => { if (!signal.aborted) setReadyKeys(result.semitones.filter((value) => Number.isInteger(value))) })
      .catch(() => { if (!signal.aborted) setReadyKeys([]) })
  }, [api, song.id, method, visible, load, readyRevision, keysAttempt])
  const savedTotal = totalSemitones(song.export_defaults?.variants?.[0] ?? ORIGINAL_KEY)
  const canApply = (total: number) => load === 'ready' && Number.isInteger(total) && Math.abs(total) <= 12 && preview === 'idle' && !guideLoading
  if (autoSession !== session && load === 'ready' && savedTotal !== 0 && readyKeys.includes(savedTotal) && canApply(savedTotal)) {
    const job: KeyJob = { total: savedTotal, keep: null }
    setAutoSession(session); setLastJob(job)
    if (savedTotal === playKey) setKeyJob(null)
    else { setKeyJob(job); setError('key', null) }
  }
  useAbortableEffect((signal) => {
    const current = engine.current
    if (!keyJob || !current) return
    const abort = new AbortController(); keyRequestRef.current = abort
    signal.addEventListener('abort', () => abort.abort())
    const total = keyJob.total
    const guideRevisionNow = latest.current.readyGuideRevision
    const withGuide = latest.current.controls.guide.enabled && current.hasTrack('guide') && guideRevisionNow !== null
    const names: TrackName[] = withGuide ? ['mr', 'vocals', 'guide'] : ['mr', 'vocals']
    void current.replaceTracks(api, song.id, names, method, total, abort.signal)
      .then((replaced) => {
        if (!replaced || engine.current !== current) return
        if (!withGuide) current.removeTrack('guide')
        switchKey(total, withGuide ? `${guideRevisionNow}@${total}` : null)
        if (keyJob.keep) latest.current.keepKey(keyJob.keep)
        setReadyKeys((old) => old.includes(total) ? old : [...old, total].sort((a, b) => a - b))
        setKeysAttempt((value) => value + 1)
      })
      .catch((reason: unknown) => { if (!abort.signal.aborted) setError('key', errorMessage(reason, keyFailure(total))) })
      .finally(() => { if (keyRequestRef.current === abort) { keyRequestRef.current = null; finishKeyJob(keyJob) } })
  }, [api, song.id, method, engine, keyJob, keyRequestRef, switchKey, finishKeyJob, setError, latest])

  function request(job: KeyJob): void {
    setLastJob(job)
    if (!engine.current || !canApply(job.total)) return
    setAutoSession(session)
    keyRequestRef.current?.abort(); keyRequestRef.current = null
    setError('key', null)
    if (job.total === playKeyRef.current) { setKeyJob(null); if (job.keep) keepKey(job.keep); return }
    setKeyJob(job)
  }
  function make(variant: Variant): void { request({ total: totalSemitones(variant), keep: { key: variant.key, gender: variant.gender } }) }
  function cancel(): void { keyRequestRef.current?.abort(); keyRequestRef.current = null; setKeyJob(null) }
  function chooseReady(total: number): void { if (total !== playKey || total !== totalSemitones({ key, gender })) make({ key: total, gender: null }) }
  function retry(): void { if (lastJob) request(lastJob) }
  return { loading: keyJob?.total ?? null, readyKeys, make, cancel, chooseReady, retry }
}
