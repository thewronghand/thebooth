import type { CSSProperties } from 'react'
import type { AnyLayout, LayerBox, SceneLayout } from '@/lib/api'
import { stageSize } from './live/scene'

const share = (length: number, whole: number): string => `${length / whole * 100}%`

export function boxPlace([left, top, right, bottom]: LayerBox, layout?: AnyLayout): CSSProperties {
  const [width, height] = stageSize(layout)
  return { left: share(left, width), top: share(top, height), width: share(right - left, width), height: share(bottom - top, height) }
}

export function picturePlace(layout: SceneLayout | undefined, waiting: boolean): CSSProperties | undefined {
  if (waiting || (layout && !layout.picture)) return { visibility: 'hidden' }
  if (!layout?.picture) return undefined
  const { name, picture, gray_contrast: contrast } = layout
  return { ...boxPlace(picture, name), ...(contrast === undefined ? {} : { filter: `grayscale(1) contrast(${contrast})` }) }
}
