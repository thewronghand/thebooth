import { useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { errorMessage, type Api, type Waveform, type WaveformKind } from '@/lib/api'

const LABEL = { mr: 'MR 파형', original: '원곡 파형' } as const

export function useLaneWave(api: Api, songId: string, kind: Exclude<WaveformKind, 'vocals'>, vocals: Waveform): { wave: Waveform | null; error: string | null } {
  const [state, setState] = useState<{ wave: Waveform | null; error: string | null }>({ wave: null, error: null })
  useAbortableEffect((signal) => {
    void api.getWaveform(songId, vocals.points, kind)
      .then((wave) => { if (!signal.aborted) setState({ wave, error: null }) })
      .catch((reason: unknown) => { if (!signal.aborted) setState({ wave: null, error: `${LABEL[kind]}: ${errorMessage(reason, '불러오지 못했습니다.')}` }) })
  }, [api, songId, kind, vocals])
  return state
}
