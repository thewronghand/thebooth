import { useRef, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { errorMessage, type Api, type SongNotes } from '@/lib/api'

interface Loaded { value: SongNotes | null; error: string | null }

export function useSongNotes(api: Api, songId: string, waiting: boolean): Loaded & { receive: (value: SongNotes) => void } {
  const [loaded, setLoaded] = useState<Loaded>({ value: null, error: null })
  const sequence = useRef(0)
  useAbortableEffect((signal) => {
    if (waiting) return
    const current = ++sequence.current
    const settle = (next: Loaded) => { if (!signal.aborted && sequence.current === current) setLoaded(next) }
    void api.getNotes(songId).then((value) => settle({ value, error: null })).catch((reason: unknown) => settle({ value: null, error: errorMessage(reason, '음정 막대를 불러오지 못했습니다.') }))
  }, [api, songId, waiting])
  return { ...loaded, receive: (value) => { sequence.current += 1; setLoaded({ value, error: null }) } }
}
