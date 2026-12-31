import { useRef } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import type { Api, MediaSlot, SceneLayout } from '@/lib/api'
import { boxPlace } from './picturePlace'
import { filledSlots, type SlotFiles } from './slotMedia'

const FILLED = 'absolute object-cover object-center'
type Place = ReturnType<typeof boxPlace>

function SlotVideo({ url, playing, style }: { url: string; playing: boolean; style: Place }) {
  const video = useRef<HTMLVideoElement>(null)
  useAbortableEffect((signal) => {
    const player = video.current
    if (player && !player.getAttribute('src')) player.setAttribute('src', url)
    signal.addEventListener('abort', () => { if (player) { player.pause(); player.removeAttribute('src'); player.load() } })
  }, [url])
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
  return <video ref={video} src={url} muted loop playsInline preload="auto" className={FILLED} style={style} />
}

interface Props { api: Pick<Api, 'slotMediaUrl'>; songId: string; files: SlotFiles; layout: SceneLayout | undefined; playing: boolean }

export function SlotMediaView({ api, songId, files, layout, playing }: Props) {
  const place = (slot: MediaSlot) => layout?.media?.[slot]
  return <>{filledSlots(files).map((slot) => {
    const file = files[slot]; const box = place(slot)
    if (!file || !box) return null
    const url = api.slotMediaUrl(songId, slot, file.filename)
    const style = boxPlace(box, layout?.name)
    return file.kind === 'video' ? <SlotVideo key={url} url={url} playing={playing} style={style} /> : <img key={url} src={url} alt="" className={FILLED} style={style} />
  })}</>
}
