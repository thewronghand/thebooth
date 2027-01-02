import { useRef, useState } from 'react'
import { TASTE_SECONDS } from '@/features/editor/tasteSegment'
import { useUnmount } from '@/hooks/useUnmount'
import { errorMessage, type Api, type ExportSettings, type ExportTrack } from '@/lib/api'
import { GuidePreviewPlayer } from './guidePreviewPlayer'
import { previewTracks } from './songLogic'

export interface GuidePreviewPatch { tracks?: ExportTrack[]; guide_db?: number }
export type GuidePreviewState = 'idle' | 'loading' | 'playing'

export function useGuidePreview(api: Api | undefined, songId: string, start: number, form: ExportSettings, onBeforePlay: () => void) {
  const player = useRef<GuidePreviewPlayer | null>(null)
  const latest = useRef(0)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const request = useRef<AbortController | null>(null)
  const [state, setState] = useState<GuidePreviewState>('idle')
  const [error, setError] = useState<string | null>(null)

  async function run(id: number, patch: GuidePreviewPatch): Promise<void> {
    if (!api || id !== latest.current) return
    const abort = new AbortController(); request.current = abort
    try {
      const { key, gender } = form.variants[0] ?? { key: 0, gender: null }
      const data = await api.previewKey(songId, { semitones: key, gender, start, duration: TASTE_SECONDS, tracks: previewTracks(form), guide: true, guide_db: form.guide_level_db, ...patch }, abort.signal)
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
  function begin(patch: GuidePreviewPatch): void {
    if (!api) return
    const id = ++latest.current
    onBeforePlay()
    player.current?.stop()
    setState('loading'); setError(null)
    queue.current = queue.current.then(() => run(id, patch))
  }
  function play(): void {
    begin({})
  }
  function retune(patch: GuidePreviewPatch): void {
    if (state !== 'idle') begin(patch)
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
