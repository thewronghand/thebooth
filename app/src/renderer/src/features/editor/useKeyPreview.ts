import { totalSemitones } from '@/features/songs/songLogic'
import { errorMessage, type Variant } from '@/lib/api'
import type { TrackControls } from './mixerEngine'
import type { MixerSession, MixerSource, Playhead } from './useMixerEngine'
import type { SetMixerError } from './useMixerSettings'

interface Playing { guide: TrackControls; reduction: number | null; pause: () => number }

export function useKeyPreview({ api, song, method }: MixerSource, { engine, playingRef, previewRequestRef, load, preview, setPreview, playKey, keyJob }: MixerSession, { setPosition, setPlaying, setRepeating }: Playhead, { guide, reduction, pause }: Playing, setError: SetMixerError) {
  async function hear(variant: Variant): Promise<void> {
    const current = engine.current; const total = totalSemitones(variant)
    if (!current || load !== 'ready' || reduction === null || total === playKey || Math.abs(total) > 12 || preview !== 'idle' || keyJob !== null) return
    const time = pause()
    if (time >= current.duration) { setError('preview', '곡 끝에서는 재생 위치를 옮긴 뒤 미리 들어 주세요.'); return }
    const activation = current.activate()
    current.seek(time); setRepeating(false); setPreview('loading'); setError('preview', null); setError('key', null)
    const abort = new AbortController(); previewRequestRef.current = abort
    try {
      await activation
      const data = await current.loadPreview(api, song.id, { semitones: variant.key, gender: variant.gender, start: time, duration: 20, mr_method: method, guide: guide.enabled, guide_db: guide.db }, abort.signal)
      if (abort.signal.aborted || engine.current !== current) return
      await current.playPreview(data, time)
      if (!abort.signal.aborted && current.playing) { playingRef.current = true; setPosition(time); setPreview('playing'); setPlaying(true) }
    } catch (reason) { if (!abort.signal.aborted) { setPreview('idle'); setError('preview', errorMessage(reason, '키 미리듣기를 만들지 못했습니다.')) } }
    finally { if (previewRequestRef.current === abort) previewRequestRef.current = null }
  }
  function stop(): void { const at = pause(); engine.current?.seek(at); setPreview('idle'); setRepeating(false) }
  return { hear, stop }
}
