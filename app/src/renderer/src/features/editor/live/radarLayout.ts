import type { Box } from './scene'

type Point = readonly [number, number]

export interface RadarLayout {
  readonly center: Point
  readonly radius: number
  readonly meter: Point
  readonly cells: number
  readonly readouts: readonly Point[]
}

export const LABEL_GAP = 13
export const CELL_HEIGHT = 6
const BASE_HEIGHT = 260
const READOUTS = 5
const RING_SPACE = 48
const EDGE = 28
const METER_RIGHT = 26
const METER_SPACE = 60
const UNDER_SPACE = 52
const UNDER_WIDTH = METER_SPACE + RING_SPACE
const UNDER_HEIGHT = 108
const UNDER_METER_BOTTOM = 82
const UNDER_METER_CELLS = 16
const UNDER_READOUT_TOP = 58
const UNDER_READOUT_STEP = 20
const READOUT_LEFT = 14
const READOUT_COLUMN = 124
const DOT_READOUT_COLUMN = 116
const BESIDE_READOUT_WIDTH = 160
const BESIDE_WIDTH = RING_SPACE + BESIDE_READOUT_WIDTH + 40
const ROOMY_READOUT_STEP = 34
const STACKED_SPACE = 150
const STACKED_READOUT_HALF = 74

function under([left, top, right, bottom]: Box, radius: number, meterStep: number, dots: boolean): RadarLayout {
  const width = right - left
  const height = bottom - top
  const column = (dots ? DOT_READOUT_COLUMN : READOUT_COLUMN) + (width - BASE_HEIGHT) / 2
  return {
    center: [left + (width - METER_SPACE) / 2, top + (height - UNDER_SPACE) / 2],
    radius,
    meter: [right - METER_RIGHT, bottom - UNDER_METER_BOTTOM],
    cells: UNDER_METER_CELLS + Math.floor((height - BASE_HEIGHT) / meterStep),
    readouts: Array.from({ length: READOUTS }, (_, index) => [left + READOUT_LEFT + (index % 2) * column, bottom - UNDER_READOUT_TOP + Math.floor(index / 2) * UNDER_READOUT_STEP] as const)
  }
}

function tallMeter([, top, right, bottom]: Box, meterStep: number): Pick<RadarLayout, 'meter' | 'cells'> {
  return { meter: [right - METER_RIGHT, bottom - EDGE - CELL_HEIGHT], cells: Math.floor((bottom - top - 2 * EDGE - CELL_HEIGHT) / meterStep) + 1 }
}

function stacked(box: Box, radius: number, meterStep: number): RadarLayout {
  const [left, top, right, bottom] = box
  const ring = radius * 2 + RING_SPACE
  const spare = bottom - top - ring
  const step = Math.min(ROOMY_READOUT_STEP, (spare - 2 * EDGE) / (READOUTS - 1))
  const gap = (spare - step * (READOUTS - 1)) / 3
  const middle = left + (right - left - METER_SPACE) / 2
  return {
    center: [middle, top + gap + ring / 2],
    radius,
    ...tallMeter(box, meterStep),
    readouts: Array.from({ length: READOUTS }, (_, index) => [middle - STACKED_READOUT_HALF, top + gap * 2 + ring + index * step] as const)
  }
}

function beside(box: Box, radius: number, meterStep: number): RadarLayout {
  const [left, top, right, bottom] = box
  const height = bottom - top
  const gap = (right - left - BESIDE_WIDTH - radius * 2) / 3
  const middle = top + height / 2
  const ring = radius * 2 + RING_SPACE
  const step = Math.min(ROOMY_READOUT_STEP, (height - 2 * EDGE) / (READOUTS - 1))
  return {
    center: [left + gap + ring / 2, middle],
    radius,
    ...tallMeter(box, meterStep),
    readouts: Array.from({ length: READOUTS }, (_, index) => [left + gap * 2 + ring, middle + (index - (READOUTS - 1) / 2) * step] as const)
  }
}

export function radarLayout(box: Box, meterStep: number, dots: boolean): RadarLayout {
  const width = box[2] - box[0]
  const height = box[3] - box[1]
  const underRadius = Math.min(width - UNDER_WIDTH, height - UNDER_HEIGHT) / 2
  const besideRadius = Math.min(width - BESIDE_WIDTH, height - 2 * EDGE) / 2
  const stackedRadius = (width - UNDER_WIDTH) / 2
  if (height - stackedRadius * 2 - RING_SPACE >= STACKED_SPACE) return stacked(box, stackedRadius, meterStep)
  return besideRadius > underRadius ? beside(box, besideRadius, meterStep) : under(box, underRadius, meterStep, dots)
}
