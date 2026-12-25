import { useMemo, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { errorMessage } from '@/lib/api'
import type { MixerSession, MixerSource } from './useMixerEngine'
import type { MixerSettings, SetMixerError } from './useMixerSettings'

export function useOriginalTrack({ api, song, method }: MixerSource, { engine, load, session }: MixerSession, { controls, dropOriginal }: MixerSettings, setError: SetMixerError): boolean {
  const [loadedSession, setLoadedSession] = useState<object | null>(null)
  const loading = load === 'ready' && controls.original.enabled && loadedSession !== session
  useAbortableEffect((signal) => {
    if (!loading) return
    void engine.current?.loadTrack(api, song.id, 'original', method, signal)
      .then(() => { if (!signal.aborted) setLoadedSession(session) })
      .catch((reason: unknown) => {
        if (signal.aborted) return
        dropOriginal()
        setError('original', errorMessage(reason, '원곡을 불러오지 못했습니다.'))
      })
  }, [api, song.id, method, engine, loading, session, dropOriginal, setError])
  return loading
}

export function useGuideTrack({ api, song, method }: MixerSource, session: MixerSession, { controls, dropGuide, setTrack, saveGuide }: MixerSettings, setError: SetMixerError) {
  const { engine, load, readyGuideRevision, playKey, playKeyRef, guideRequestRef, loadedGuideKey, markGuideLoaded } = session
  const [failure, setFailure] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [requesting, setRequesting] = useState(false)
  const keyLoading = session.keyJob?.total ?? null
  if (load === 'ready' && readyGuideRevision === null && controls.guide.enabled) dropGuide()
  const trackKey = readyGuideRevision === null ? null : `${readyGuideRevision}@${playKey}`
  if (load === 'ready' && loadedGuideKey !== null && (trackKey === null || (keyLoading === null && loadedGuideKey !== trackKey))) markGuideLoaded(null)
  const run = useMemo(() => JSON.stringify([song.id, method, load, readyGuideRevision, trackKey, keyLoading, controls.guide.enabled, attempt]), [song.id, method, load, readyGuideRevision, trackKey, keyLoading, controls.guide.enabled, attempt])
  if (failure !== null && failure !== run) setFailure(null)
  const autoLoading = load === 'ready' && trackKey !== null && keyLoading === null && controls.guide.enabled && loadedGuideKey !== trackKey && failure !== run
  useAbortableEffect((signal) => {
    const current = engine.current
    if (!current || load !== 'ready' || !current.hasTrack('mr') || !current.hasTrack('vocals')) return
    if (readyGuideRevision === null) {
      current.removeTrack('guide')
      return
    }
    if (loadedGuideKey === trackKey || keyLoading !== null) return
    current.removeTrack('guide')
    if (!controls.guide.enabled || failure === run) return
    const abort = new AbortController()
    guideRequestRef.current?.abort(); guideRequestRef.current = abort
    void current.loadTrack(api, song.id, 'guide', method, abort.signal, playKeyRef.current)
      .then(() => { if (!abort.signal.aborted && engine.current === current) { markGuideLoaded(trackKey); setError('guide', null) } })
      .catch((reason: unknown) => { if (!abort.signal.aborted) { setFailure(run); setError('guide', errorMessage(reason, '가이드를 불러오지 못했습니다.')) } })
      .finally(() => { if (guideRequestRef.current === abort) { guideRequestRef.current = null; setRequesting(false) } })
    signal.addEventListener('abort', () => abort.abort())
  }, [api, song.id, method, engine, load, readyGuideRevision, trackKey, keyLoading, controls.guide.enabled, attempt, setError, loadedGuideKey, markGuideLoaded, failure, run, guideRequestRef, playKeyRef])

  async function toggle(): Promise<void> {
    if (controls.guide.enabled) { guideRequestRef.current?.abort(); setTrack('guide', { enabled: false }); saveGuide(false); return }
    if (song.status.notes !== 'ready' || song.note_count === 0 || readyGuideRevision === null || load !== 'ready') return
    const current = engine.current
    if (!current) return
    if (keyLoading !== null) return
    if (!current.hasTrack('guide') || loadedGuideKey !== trackKey) {
      const abort = new AbortController(); guideRequestRef.current = abort; setRequesting(true)
      try {
        await current.loadTrack(api, song.id, 'guide', method, abort.signal, playKeyRef.current)
        if (abort.signal.aborted || engine.current !== current) return
        markGuideLoaded(trackKey)
      } catch (reason) { if (!abort.signal.aborted) setError('guide', errorMessage(reason, '가이드를 불러오지 못했습니다.')); return }
      finally { if (guideRequestRef.current === abort) { guideRequestRef.current = null; setRequesting(false) } }
    }
    setTrack('guide', { enabled: true }); setError('guide', null); saveGuide(true)
  }
  function retry(): void { if (controls.guide.enabled) setAttempt((value) => value + 1); else void toggle() }
  return { loading: requesting || autoLoading, toggle, retry }
}
