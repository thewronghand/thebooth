import { useRef, useState } from 'react'
import { TASTE_SECONDS } from '@/features/editor/TastePanel'
import { useUnmount } from '@/hooks/useUnmount'
import { errorMessage, type Api, type MrMethod, type Variant } from '@/lib/api'
import { GuidePreviewPlayer } from './guidePreviewPlayer'

export interface GuidePreviewSettings { variant: Variant; mr_method: MrMethod; guide_db: number }
export type GuidePreviewState = 'idle' | 'loading' | 'playing'

export function useGuidePreview(api: Api | undefined, songId: string, start: number, onBeforePlay: () => void) {
  const player = useRef<GuidePreviewPlayer | null>(null)
  const latest = useRef(0)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const request = useRef<AbortController | null>(null)
  const [state, setState] = useState<GuidePreviewState>('idle')
  const [error, setError] = useState<string | null>(null)

  async function run(id: number, settings: GuidePreviewSettings): Promise<void> {
    if (!api || id !== latest.current) return
    const abort = new AbortController(); request.current = abort
    try {
      const data = await api.previewKey(songId, { semitones: settings.variant.key, gender: settings.variant.gender, start, duration: TASTE_SECONDS, mr_method: settings.mr_method, guide: true, peak_guide: true, guide_db: settings.guide_db }, abort.signal)
      if (id !== latest.current) return
      player.current ??= new GuidePreviewPlayer()
      const current = player.current
      const clip = await current.decode(data)
      if (id !== latest.current) return
      const started = await current.start(clip, () => { if (id === latest.current) setState('idle') })
      if (started && id === latest.current) setState('playing')
    } catch (reason) {
      if (id === latest.current && !abort.signal.aborted) { setState('idle'); setError(errorMessage(reason, '가이드 미리듣기를 만들지 못했습니다.')) }
    } finally { if (request.current === abort) request.current = null }
  }
  function play(settings: GuidePreviewSettings): void {
    if (!api) return
    const id = ++latest.current
    onBeforePlay()
    player.current?.stop()
    setState('loading'); setError(null)
    queue.current = queue.current.then(() => run(id, settings))
  }
  function retune(settings: GuidePreviewSettings): void {
    if (state !== 'idle') play(settings)
  }
  function stop(): void {
    latest.current += 1
    player.current?.stop()
    setState('idle'); setError(null)
  }
  useUnmount(() => {
    latest.current += 1
    request.current?.abort()
    void player.current?.close()
  })
  return { state, error, play, retune, stop }
}
