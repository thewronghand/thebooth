import { useRef, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import type { AnyLayout, PictureCloseup as Closeup } from '@/lib/api'
import { boxPlace } from './picturePlace'

const FILLED = 'block h-full w-full object-cover object-center'

export function PictureCloseup({ closeup: { box, zoom, focus: [x, y] }, layout, backgroundColor, children }: { closeup: Closeup; layout: AnyLayout | undefined; backgroundColor?: string; children: (className: string, style: CSSProperties) => ReactNode }) {
  return <div aria-hidden="true" data-testid="editor-monitor-closeup" className="absolute overflow-hidden" style={{ ...boxPlace(box, layout), backgroundColor }}>
    {children(FILLED, { transform: `scale(${zoom})`, transformOrigin: `${x * 100}% ${y * 100}%` })}
  </div>
}

export function VideoEcho({ video, className, style }: { video: RefObject<HTMLVideoElement | null>; className: string; style: CSSProperties }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useAbortableEffect((signal) => {
    const player = video.current; const element = canvas.current; const context = element?.getContext('2d')
    if (!player || !element || !context) return
    const copy = () => {
      const { videoWidth: width, videoHeight: height } = player
      if (width === 0 || height === 0) return
      if (element.width !== width || element.height !== height) { element.width = width; element.height = height }
      context.drawImage(player, 0, 0, width, height)
    }
    const next = (): number => player.requestVideoFrameCallback(() => { copy(); request = next() })
    let request = next()
    if (player.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) copy()
    signal.addEventListener('abort', () => player.cancelVideoFrameCallback(request))
  }, [video])
  return <canvas ref={canvas} className={className} style={style} />
}
