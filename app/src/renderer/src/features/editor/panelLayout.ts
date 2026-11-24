/** 편집기 패널 크기(앱 설정, 곡별 아님). 렌더러 localStorage 키 하나에 둔다. */
export const LAYOUT_KEY = 'thebooth.editor.layout.v1'

export interface PanelLayout { inspectorWidth?: number; timelineHeight?: number }

export const INSPECTOR_DEFAULT = 320
export const INSPECTOR_MIN = 260
export const INSPECTOR_MAX = 560
/** 인스펙터를 넓혀도 왼쪽 열(모니터·재생 컨트롤·믹서)에 남겨 둘 폭. */
export const LEFT_COLUMN_MIN = 480
/** 창이 줄어 화면 값만 줄어든 저장값도 받아 두기 위한 넉넉한 상한(깨진 값 거르기용). */
const TIMELINE_STORED_MAX = 4000
/** 모니터 최소 높이 160px + 모니터 칸 위아래 여백(p-2) 16px. */
export const MONITOR_RESERVE = 176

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

/** 지금 CSS 기본값(`clamp(112px,20vh,220px)` / 높이 640 미만 80px)을 숫자로. */
export function timelineDefault(windowHeight: number, shortHeight: boolean): number {
  return shortHeight ? 80 : clamp(Math.round(windowHeight * 0.2), 112, 220)
}

/** 모니터가 최소 높이를 지키는 상세 트랙 최대 높이. `monitorFits`와 같은 기준(나머지 높이 + 176). */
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
    if (clean.inspectorWidth === undefined && clean.timelineHeight === undefined) storage.removeItem(LAYOUT_KEY)
    else storage.setItem(LAYOUT_KEY, JSON.stringify(clean))
  } catch { /* 저장소를 쓸 수 없으면 이번 실행에서만 유지한다 */ }
}
