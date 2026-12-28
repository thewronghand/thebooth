import type { Box } from './scene'

export interface TrailLayout {
  readonly margin: number
  readonly pitchSpan: number
  readonly rowGap: number
  readonly rowY: number
  readonly rest: number
  readonly speed: number
  readonly cameraLead: number
}

const MARGIN = 28
const ROOMY_MARGIN = 36
const MARGIN_SHARE = 0.125
export const HEADER = 34
export const CAMERA_SECONDS = 0.7
const NAME_SPACE = 26
const KEPT_WIDTH = 260
const KEPT_HEIGHT = 260
const BASE_ROWS_HEIGHT = 226
const BASE_ROW_WIDTH = 204
const BASE_ROW_GAP = 92
const BETWEEN_ROWS = 28
const BELOW_ROW = 100
const ABOVE_SPACE = 2
const STEP_PER_SECOND = 56

export function trailLayout([left, top, right, bottom]: Box): TrailLayout {
  const width = right - left
  const height = bottom - top
  const margin = Math.min(ROOMY_MARGIN, MARGIN + Math.max(0, width - KEPT_WIDTH) * MARGIN_SHARE)
  const grow = Math.sqrt((height - HEADER) / BASE_ROWS_HEIGHT)
  const rowGap = BASE_ROW_GAP * grow
  const pitchSpan = rowGap - BETWEEN_ROWS
  const rowY = height - BELOW_ROW * Math.min(1, grow)
  const above = rowY - HEADER - pitchSpan / 2
  const room = Math.min(1, (height - NAME_SPACE - rowY - pitchSpan / 2) / rowGap)
  const kept = width === KEPT_WIDTH && height === KEPT_HEIGHT
  return {
    margin,
    pitchSpan,
    rowGap,
    rowY,
    rest: Math.max(0, above - rowGap - ABOVE_SPACE),
    speed: STEP_PER_SECOND * Math.sqrt((width - 2 * margin) / BASE_ROW_WIDTH),
    cameraLead: kept ? 0 : CAMERA_SECONDS * (1 - Math.cbrt(room))
  }
}
