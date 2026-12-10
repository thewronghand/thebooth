export const LAYOUT_KEY = 'thebooth.editor.layout.v1'

export interface PanelLayout { inspectorWidth?: number; timelineHeight?: number; snap?: boolean }

export const INSPECTOR_DEFAULT = 320
export const INSPECTOR_MIN = 260
export const INSPECTOR_MAX = 560
export const LEFT_COLUMN_MIN = 480
const TIMELINE_STORED_MAX = 4000
const MONITOR_MIN_HEIGHT = 160
const MONITOR_CELL_PADDING = 16
export const MONITOR_RESERVE = MONITOR_MIN_HEIGHT + MONITOR_CELL_PADDING

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function layoutStorage(): StorageLike | null {
  try { return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null } catch { return null }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

export function inspectorMax(windowWidth: number): number {
  return clamp(windowWidth - LEFT_COLUMN_MIN, INSPECTOR_MIN, INSPECTOR_MAX)
}

export function timelineMin(shortHeight: boolean): number { return shortHeight ? 80 : 112 }

export function timelineDefault(windowHeight: number, shortHeight: boolean): number {
  return shortHeight ? 80 : clamp(Math.round(windowHeight * 0.2), 112, 220)
}

export function timelineMax(windowHeight: number, otherHeight: number, shortHeight: boolean): number {
  return Math.max(timelineMin(shortHeight), Math.floor(windowHeight - otherHeight - MONITOR_RESERVE))
}

function valid(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? Math.round(value) : undefined
}

export function parseLayout(text: string | null): PanelLayout {
  if (!text) return {}
  let value: unknown
  try { value = JSON.parse(text) } catch { return {} }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const record = value as Record<string, unknown>
  const layout: PanelLayout = {}
  const inspectorWidth = valid(record.inspectorWidth, INSPECTOR_MIN, INSPECTOR_MAX)
  const timelineHeight = valid(record.timelineHeight, 80, TIMELINE_STORED_MAX)
  if (inspectorWidth !== undefined) layout.inspectorWidth = inspectorWidth
  if (timelineHeight !== undefined) layout.timelineHeight = timelineHeight
  if (typeof record.snap === 'boolean') layout.snap = record.snap
  return layout
}

export function readLayout(storage: StorageLike | null): PanelLayout {
  if (!storage) return {}
  try { return parseLayout(storage.getItem(LAYOUT_KEY)) } catch { return {} }
}

export function writeLayout(storage: StorageLike | null, layout: PanelLayout): void {
  if (!storage) return
  const clean = parseLayout(JSON.stringify(layout))
  try {
    if (!Object.keys(clean).length) storage.removeItem(LAYOUT_KEY)
    else storage.setItem(LAYOUT_KEY, JSON.stringify(clean))
  } catch { /* 외부 제약: localStorage는 차단·용량 초과면 예외를 던진다. */ }
}
