const BIN_MS = 2
const KEPT_MS = 10000
const COMPARED_MS = 6000
const LONGEST_MS = 1500
const MIN_PAIRS = 1000
const MIN_MATCH = 0.9
const FLOOR = 1e-10
const MIN_VARIANCE = 0.01

class Envelope {
  private readonly sums = new Map<number, [number, number]>()

  add(startMs: number, samples: ArrayLike<number>, rate: number): void {
    for (let index = 0; index < samples.length; index += 1) {
      const bin = Math.floor((startMs + index * 1000 / rate) / BIN_MS)
      const value = samples[index]
      const sum = this.sums.get(bin)
      if (sum) { sum[0] += value * value; sum[1] += 1 } else this.sums.set(bin, [value * value, 1])
    }
    const newest = Math.floor((startMs + samples.length * 1000 / rate) / BIN_MS)
    for (const bin of this.sums.keys()) if (bin < newest - KEPT_MS / BIN_MS) this.sums.delete(bin)
  }
  get newest(): number { return Math.max(-Infinity, ...this.sums.keys()) }
  level(bin: number): number {
    const sum = this.sums.get(bin)
    return sum ? Math.log(sum[0] / sum[1] + FLOOR) : Number.NaN
  }
}

export class InputDelay {
  private readonly heard = new Envelope()
  private readonly arrived = new Envelope()

  captured(heardMs: number, samples: ArrayLike<number>, rate: number): void { this.heard.add(heardMs, samples, rate) }
  received(contextMs: number, samples: ArrayLike<number>, rate: number): void { this.arrived.add(contextMs, samples, rate) }

  measure(): number | null {
    const last = this.arrived.newest - 1
    if (!Number.isFinite(last)) return null
    const bins = COMPARED_MS / BIN_MS
    const arrived = Float64Array.from({ length: bins }, (_, index) => this.arrived.level(last - bins + 1 + index))
    const lags = LONGEST_MS / BIN_MS
    const heard = Float64Array.from({ length: bins + lags }, (_, index) => this.heard.level(last - bins - lags + 1 + index))
    let best = { lag: -1, match: -1 }
    for (let lag = 0; lag <= lags; lag += 1) {
      const match = correlation(arrived, heard, lags - lag)
      if (match > best.match) best = { lag, match }
    }
    return best.match >= MIN_MATCH ? best.lag * BIN_MS / 1000 : null
  }
}

function correlation(arrived: Float64Array, heard: Float64Array, shift: number): number {
  let count = 0, sumA = 0, sumH = 0, sumAA = 0, sumHH = 0, sumAH = 0
  for (let index = 0; index < arrived.length; index += 1) {
    const a = arrived[index], h = heard[index + shift]
    if (Number.isNaN(a) || Number.isNaN(h)) continue
    count += 1; sumA += a; sumH += h; sumAA += a * a; sumHH += h * h; sumAH += a * h
  }
  if (count < MIN_PAIRS) return -1
  const spreadA = sumAA - sumA * sumA / count, spreadH = sumHH - sumH * sumH / count
  return spreadA > MIN_VARIANCE * count && spreadH > MIN_VARIANCE * count ? (sumAH - sumA * sumH / count) / Math.sqrt(spreadA * spreadH) : -1
}
