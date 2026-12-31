import { useRef, type RefObject } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import type { AnyLayout, Api, LayerBox, MediaSlot } from '@/lib/api'
import { boxPlace } from './picturePlace'
import { filledSlots, type SlotFiles } from './slotMedia'

const FILLED = 'absolute object-cover object-center'
type Place = ReturnType<typeof boxPlace>

export interface StillTime { at: number; onSeeked: () => void }
export type SlotPlayers = Map<MediaSlot, HTMLVideoElement>
interface VideoProps { url: string; slot: MediaSlot; playing: boolean; style: Place; players?: RefObject<SlotPlayers>; still?: StillTime }

function SlotVideo({ url, slot, playing, style, players, still }: VideoProps) {
  const video = useRef<HTMLVideoElement>(null)
  const seeked = useLatestRef(still?.onSeeked)
  const at = still?.at
  useAbortableEffect((signal) => {
    const player = video.current
    if (player && !player.getAttribute('src')) player.setAttribute('src', url)
    signal.addEventListener('abort', () => { if (player) { player.pause(); player.removeAttribute('src'); player.load() } })
  }, [url])
  useAbortableEffect((signal) => {
    const player = video.current
    if (!player || at === undefined) return
    const seek = () => { player.currentTime = at % player.duration }
    if (player.readyState >= HTMLMediaElement.HAVE_METADATA) seek()
    else player.addEventListener('loadedmetadata', seek, { signal, once: true })
    player.addEventListener('seeked', () => seeked.current?.(), { signal })
  }, [url, at, seeked])
  useAbortableEffect((signal) => {
    const player = video.current
    if (!player) return
    const sync = () => {
      if (!playing || document.hidden) player.pause()
      else if (player.paused) void player.play().catch(() => {})
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    signal.addEventListener('abort', () => document.removeEventListener('visibilitychange', sync))
  }, [url, playing])
  useAbortableEffect((signal) => {
    const [player, known] = [video.current, players?.current]
    if (!player || !known) return
    known.set(slot, player)
    signal.addEventListener('abort', () => { if (known.get(slot) === player) known.delete(slot) })
  }, [url, slot, players])
  return <video ref={video} src={url} muted loop playsInline preload="auto" className={FILLED} style={style} />
}

export type SlotPlaces = Partial<Record<MediaSlot, LayerBox>>

interface Props { api: Pick<Api, 'slotMediaUrl'>; songId: string; files: SlotFiles; places: SlotPlaces | undefined; layout: AnyLayout | undefined; playing: boolean; players?: RefObject<SlotPlayers>; still?: StillTime }

export function SlotMediaView({ api, songId, files, places, layout, playing, players, still }: Props) {
  return <>{filledSlots(files).map((slot) => {
    const file = files[slot]; const box = places?.[slot]
    if (!file || !box) return null
    const url = api.slotMediaUrl(songId, slot, file.filename)
    const style = boxPlace(box, layout)
    return file.kind === 'video' ? <SlotVideo key={url} url={url} slot={slot} playing={playing} style={style} players={players} still={still} /> : <img key={url} src={url} alt="" className={FILLED} style={style} />
  })}</>
}
