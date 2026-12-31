export interface HeatLayout {
  readonly baseline: number
  readonly wave: number
  readonly top: number
  readonly rows: number
  readonly rowStep: number
  readonly height: number
  readonly step: number
  readonly width: number
  readonly bloom: number
  readonly wider: number
}

interface Lattice { readonly rows: number; readonly rowStep: number; readonly height: number; readonly step: number; readonly width: number; readonly grid: number }

const BASE_HEIGHT = 110
const BASELINE = 40
const WAVE = 22
const TOP = 50
const BLOOM = 4
const WAVE_SHARE = 0.28
const ROW_PER_EXTRA = 8
const SMOOTH: Lattice = { rows: 10, rowStep: 5.2, height: 3.6, step: 9, width: 7, grid: 0 }
const DOTS: Lattice = { rows: 9, rowStep: 6, height: 4, step: 10, width: 8, grid: 2 }

function snapped(value: number, grid: number): number {
  return grid > 0 ? Math.floor(value / grid) * grid : value
}

export function heatLayout(boxHeight: number, semitones: number, dots: boolean): HeatLayout {
  const base = dots ? DOTS : SMOOTH
  const extra = boxHeight - BASE_HEIGHT
  const share = extra * (1 - WAVE_SHARE)
  const rows = Math.min(Math.max(base.rows, Math.ceil(semitones) + 1), base.rows + Math.floor(share / ROW_PER_EXTRA))
  const grown = snapped((share - (rows - base.rows) * base.rowStep) / rows, base.grid)
  const waveExtra = extra - (rows - base.rows) * base.rowStep - grown * rows
  const wider = snapped(base.step * (Math.sqrt((base.rowStep + grown) / base.rowStep) - 1), base.grid)
  return {
    baseline: BASELINE + waveExtra,
    wave: WAVE + waveExtra,
    top: TOP + waveExtra,
    rows,
    rowStep: base.rowStep + grown,
    height: base.height + grown,
    step: base.step + wider,
    width: base.width + wider,
    bloom: BLOOM + wider,
    wider
  }
}
