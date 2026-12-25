import { useCallback, useState } from 'react'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import type { Api, Song } from '@/lib/api'
import type { TrackName } from './mixerEngine'
import { useExportLevel } from './useExportLevel'
import { useKeyPreview } from './useKeyPreview'
import { useMixerEngine, type MixerSource, type Playhead } from './useMixerEngine'
import { useMixerSettings, type MixerErrorKind } from './useMixerSettings'
import { useGuideTrack, useOriginalTrack } from './useMixerTracks'
import { usePlayKey } from './usePlayKey'
import { useTransport } from './useTransport'

export type { MixerErrorKind }
export type LaneName = Exclude<TrackName, 'guide'>
interface Props extends Playhead {
  api: Api; song: Song; visible: boolean
  duration: number
  block: { show: number; hide: number } | undefined
  onSaved: (song: Song) => void
}

export function useMixer({ api, song, visible, duration, block, onSaved, ...playhead }: Props) {
  const [errorState, setErrors] = useState<Record<MixerErrorKind, string | null>>({ load: null, peak: null, preview: null, guide: null, original: null, save: null, mixerSave: null, playback: null, key: null })
  const setError = useCallback((kind: MixerErrorKind, message: string | null) => setErrors((old) => old[kind] === message ? old : { ...old, [kind]: message }), [])
  const method = song.export_defaults?.mr_method ?? 'stems'
  const source: MixerSource = { api, song, method, visible }
  const latest = useLatestRef({ position: playhead.position, onSaved })
  const settings = useMixerSettings({ api, song, visible, latest, setError })
  const { controls, setTrack } = settings
  const mix = useMixerEngine(source, playhead, latest, setError)
  const { engine, load } = mix
  useApplyEffect(() => { engine.current?.setControls(controls) }, [engine, controls, load])
  const originalLoading = useOriginalTrack(source, mix, settings, setError)
  const guide = useGuideTrack(source, mix, settings, setError)
  const level = useExportLevel(source, mix, controls.guide, setError)
  const playKey = usePlayKey(source, mix, settings, guide.loading, setError)
  const transport = useTransport(source, mix, playhead, { block, duration }, level.reduction, setError)
  const keyPreview = useKeyPreview(source, mix, playhead, { guide: controls.guide, reduction: level.reduction, pause: transport.pause }, setError)

  function toggleMute(name: LaneName): void {
    if (name === 'original') setError('original', null)
    setTrack(name, { enabled: !controls[name].enabled })
  }
  function retry(kind: MixerErrorKind): void {
    if (kind === 'load') mix.retry()
    else if (kind === 'key') playKey.retry()
    else if (kind === 'peak') level.retry()
    else if (kind === 'guide') guide.retry()
    else if (kind === 'original') toggleMute('original')
    else if (kind === 'save') settings.commitGuide(controls.guide.db)
    else if (kind === 'mixerSave') settings.retrySave()
    else setError(kind, null)
  }
  return {
    clock: mix.clock,
    mixer: {
      controls, load, guideLoading: guide.loading, originalLoading, guideSaving: settings.saving, reduction: level.reduction,
      errors: mix.failed ? { ...errorState, load: '믹서를 준비하지 못했습니다.' } : errorState,
      key: settings.key, gender: settings.gender, preview: mix.preview, method, playKey: mix.playKey, keyLoading: playKey.loading, readyKeys: playKey.readyKeys,
      setTrack, commitGuide: settings.commitGuide, toggleGuide: guide.toggle, toggleMute,
      ...transport,
      hearKey: keyPreview.hear, stopPreview: keyPreview.stop, makeKey: playKey.make, cancelKey: playKey.cancel, chooseReadyKey: playKey.chooseReady,
      retry
    }
  }
}
