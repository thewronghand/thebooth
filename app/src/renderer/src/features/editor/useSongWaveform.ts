import { useCallback, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { errorMessage, type Api, type Song, type Waveform } from '@/lib/api'

export function useSongWaveform(api: Api, song: Song) {
  const [waveform, setWaveform] = useState<Waveform | null>(null)
  const [load, setLoad] = useState<{ key: string; api: Api; status: 'ready' | 'error' } | null>(null)
  const key = JSON.stringify([song.id, song.status.separation])
  const status = load?.key === key && load.api === api ? load.status : 'loading'
  const receive = useCallback((wave: Waveform) => { setWaveform(wave); setLoad({ key, api, status: 'ready' }) }, [api, key])
  const fail = useCallback(() => setLoad({ key, api, status: 'error' }), [api, key])
  return { waveform, active: status === 'ready' ? waveform : null, status, receive, fail }
}

export type SongWaveform = ReturnType<typeof useSongWaveform>

export function useWaveformLoad(api: Api, song: Song, { receive, fail }: SongWaveform, report: (message: string | null) => void): void {
  useAbortableEffect((signal) => {
    if (song.status.separation !== 'ready') return
    void api.getWaveform(song.id, 10000).then((wave) => { if (!signal.aborted) receive(wave) }).catch((reason: unknown) => { if (!signal.aborted) { fail(); report(errorMessage(reason, '파형을 불러오지 못했습니다.')) } })
  }, [api, song.id, song.status.separation, receive, fail, report])
}
