import type { CSSProperties } from 'react'
import type { AnyLayout, LayerBox, SceneLayout, VideoFrame } from '@/lib/api'
import { stageSize } from './live/scene'

const share = (length: number, whole: number): string => `${length / whole * 100}%`

export function boxPlace([left, top, right, bottom]: LayerBox, layout?: AnyLayout): CSSProperties {
  const [width, height] = stageSize(layout)
  return { left: share(left, width), top: share(top, height), width: share(right - left, width), height: share(bottom - top, height) }
}

export function framePlace({ size: [width, height], kept, placed }: VideoFrame, layout: AnyLayout | undefined): CSSProperties {
  const scale = (placed[3] - placed[1]) / (kept[3] - kept[1])
  const [stageWidth, stageHeight] = stageSize(layout).map((length) => length * scale) as [number, number]
  return { left: share((placed[0] + placed[2] - stageWidth) / 2, width), top: share(placed[1] - kept[1] * scale, height), width: share(stageWidth, width), height: share(stageHeight, height) }
}

export function picturePlace(layout: SceneLayout | undefined, waiting: boolean): CSSProperties | undefined {
  if (waiting || (layout && !layout.picture)) return { visibility: 'hidden' }
  if (!layout?.picture) return undefined
  const { name, picture, gray_contrast: contrast } = layout
  return { ...boxPlace(picture, name), ...(contrast === undefined ? {} : { filter: `grayscale(1) contrast(${contrast})` }) }
}
