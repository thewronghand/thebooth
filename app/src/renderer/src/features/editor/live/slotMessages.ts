import type { SquareView, TrackerColors, SlotName, VisualizerScene, VisualizerStyle, WideView } from '@/lib/api'
import type { OutlinesOff } from '../outlines'
import type { PickedSlot } from '../slotNames'
import type { VisualizerFont } from './fonts'
import type { SplitViews } from './live'

export interface Views { square: SquareView; wide: WideView; split?: SplitViews }

export interface SlotScene {
  key: string
  slot: PickedSlot
  views: Views
  data: VisualizerScene
  semitones: number
  style: VisualizerStyle
  dots?: boolean
  tracker?: { backed: readonly SlotName[]; colors: TrackerColors }
}
export interface SlotLook { opacity: number; style: VisualizerStyle; outlinesOff?: OutlinesOff }
export interface SlotPaint { moment: number; scale: number; seconds: number }
export interface SlotPicture { image: ImageBitmap; x: number; y: number; scale: number }

export type SlotMessage =
  | { type: 'fonts'; version: number; fonts: readonly VisualizerFont[] }
  | { type: 'scene'; version: number; scene: SlotScene }
  | { type: 'look'; version: number; look: SlotLook }
  | { type: 'paint'; paint: SlotPaint }

export type SlotAnswer =
  | { type: 'picture'; version: number; picture: SlotPicture | null }
  | { type: 'failed'; version: number; reason: string }

export interface SlotWorkerHandle {
  onmessage: ((event: MessageEvent<SlotAnswer>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  postMessage(message: SlotMessage): void
  terminate(): void
}
