import { useCallback, useRef, useState, type RefObject } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { errorMessage, type Api, type Song, type TasteResult } from '@/lib/api'
import { interval } from '@/lib/scheduler'
import { TasteEngine } from './tasteEngine'
import { initialPlayer, reduce, type PlayerEffect, type PlayerEvent, type PlayerState, type TasteListen, type ValidResult } from './tastePlayer'
import { centis } from './tasteSegment'

function validFor(items: TasteResult[], segment: number | null, model: string): ValidResult[] {
  if (segment === null) return []
  return items.filter((item) => item.valid && item.model_id === model && centis(item.start) === centis(segment)).map((item) => ({ id: item.taste_id, model: item.model_id, gains: [item.gains.mr, item.gains.vocals, item.gains.mix] }))
}

export function useTastePlayer(api: Api, song: Song, selectedModel: string, beforePlay: () => void) {
  const [results, setResults] = useState<TasteResult[]>([])
  const [listError, setListError] = useState<string | null>(null)
  const [player, setPlayer] = useState<PlayerState>(() => initialPlayer(null, selectedModel))
  const playerRef = useRef(player)
  const segmentRef = useRef<number | null>(player.segment)
  const modelRef = useRef(selectedModel)
  const engineRef = useRef<TasteEngine | null>(null)
  const latestRef = useLatestRef({ results, run, refresh })
  const dispatch = useCallback((event: PlayerEvent) => {
    const { state, effects } = reduce(playerRef.current, event)
    playerRef.current = state
    setPlayer(state)
    latestRef.current.run(effects)
  }, [latestRef])

  function refresh(signal?: AbortSignal): Promise<TasteResult[] | null> {
    return api.listTastes(song.id).then((value) => {
      if (signal?.aborted) return null
      setResults(value.items); setListError(null)
      dispatch({ type: 'resultsChanged', valid: validFor(value.items, segmentRef.current, modelRef.current), position: engineRef.current?.position ?? 0 })
      return value.items
    }).catch((reason: unknown) => { if (!signal?.aborted) setListError(errorMessage(reason, '맛보기 결과를 불러오지 못했습니다.')); return null })
  }

  const reload = useCallback((signal?: AbortSignal) => latestRef.current.refresh(signal), [latestRef])
  function run(effects: PlayerEffect[]): void {
    const getEngine = () => {
      if (!engineRef.current) {
        engineRef.current = new TasteEngine()
        engineRef.current.onEnd = () => dispatch({ type: 'ended' })
      }
      return engineRef.current
    }
    const fetcher = (key: string) => {
      const [kind, id, listen] = key.split(':')
      return () => kind === 'source' ? api.tasteSource(song.id, Number(id) / 100) : api.tasteTrack(song.id, id, listen === 'vocals' ? 'vocals' : 'mr')
    }
    for (const effect of effects) {
      if (effect.type === 'beforePlay') beforePlay()
      else if (effect.type === 'load') {
        const value = getEngine()
        void value.load(effect.key, fetcher(effect.key)).then(
          (gain) => dispatch({ type: 'loaded', key: effect.key, gain, position: value.position }),
          (reason: unknown) => dispatch({ type: 'loadFailed', key: effect.key, message: errorMessage(reason, reason instanceof Error ? reason.message : '맛보기를 재생하지 못했습니다.') }))
      } else if (effect.type === 'start') {
        const value = getEngine()
        void value.start(effect.key, effect.position, effect.loop, effect.attenuation).catch((reason: unknown) => dispatch({ type: 'startFailed', key: effect.key, message: errorMessage(reason, '맛보기를 재생하지 못했습니다.'), position: effect.position }))
      }
      else if (effect.type === 'stop') engineRef.current?.stop()
      else if (effect.type === 'setLoop') engineRef.current?.setLoop(effect.loop)
      else if (effect.type === 'release') engineRef.current?.release(effect.keep)
      else { void engineRef.current?.close(); engineRef.current = null }
    }
  }
  const selectModel = useCallback((model: string) => {
    modelRef.current = model
    dispatch({ type: 'preferredModel', model })
    dispatch({ type: 'resultsChanged', valid: validFor(latestRef.current.results, segmentRef.current, model), position: engineRef.current?.position ?? 0 })
  }, [dispatch, latestRef])
  const stop = useCallback(() => dispatch({ type: 'stop', position: engineRef.current?.position ?? 0 }), [dispatch])
  function pause(): void { dispatch({ type: 'pause', position: engineRef.current?.position ?? 0 }) }
  function choose(listen: TasteListen): void { dispatch({ type: 'choose', listen, position: engineRef.current?.position ?? 0 }) }
  function changeSegment(changed: number): void {
    segmentRef.current = changed
    dispatch({ type: 'changeStart', segment: changed })
    dispatch({ type: 'resultsChanged', valid: validFor(results, changed, modelRef.current), position: engineRef.current?.position ?? 0 })
  }
  return { player, listError, engineRef, dispatch, reload, selectModel, stop, pause, choose, changeSegment }
}

export type TastePlayer = ReturnType<typeof useTastePlayer>

export function useTastePlayhead(engineRef: RefObject<TasteEngine | null>, playing: boolean): number {
  const [playhead, setPlayhead] = useState(0)
  useAbortableEffect((signal) => {
    if (!playing) return
    interval(() => { if (engineRef.current) setPlayhead(engineRef.current.position) }, 100, signal)
  }, [engineRef, playing])
  return playhead
}

export function useTasteSeek({ player, dispatch, pause }: Pick<TastePlayer, 'player' | 'dispatch' | 'pause'>) {
  const [drag, setDrag] = useState<number | null>(null)
  const scrub = useRef<{ resume: boolean } | null>(null)
  function begin(): void {
    const resume = player.phase.kind !== 'idle'
    scrub.current = { resume }
    if (resume) pause()
  }
  function end(time: number): void {
    const resume = scrub.current?.resume ?? false
    scrub.current = null
    setDrag(null)
    dispatch({ type: 'seek', position: time })
    if (resume) dispatch({ type: 'play' })
  }
  return { drag, begin, move: setDrag, end }
}
