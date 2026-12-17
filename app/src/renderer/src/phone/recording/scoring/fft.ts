type Samples = Float32Array | Float64Array

export class Fft {
  private readonly cos: Float32Array
  private readonly sin: Float32Array
  private readonly order: Uint32Array

  constructor(readonly size: number) {
    const half = size / 2
    this.cos = Float32Array.from({ length: half }, (_, index) => Math.cos(2 * Math.PI * index / size))
    this.sin = Float32Array.from({ length: half }, (_, index) => Math.sin(2 * Math.PI * index / size))
    this.order = new Uint32Array(size)
    for (let index = 1; index < size; index += 1) this.order[index] = this.order[index >> 1] >> 1 | (index & 1 ? half : 0)
  }

  run(re: Samples, im: Samples, inverse = false): void {
    const { size, cos, sin, order } = this
    for (let index = 0; index < size; index += 1) {
      const other = order[index]
      if (other <= index) continue
      const [x, y] = [re[index], im[index]]
      re[index] = re[other]; im[index] = im[other]
      re[other] = x; im[other] = y
    }
    const sign = inverse ? 1 : -1
    for (let span = 2; span <= size; span *= 2) {
      const half = span / 2
      const step = size / span
      for (let first = 0; first < size; first += span) {
        for (let offset = 0, turn = 0; offset < half; offset += 1, turn += step) {
          const a = first + offset
          const b = a + half
          const wr = cos[turn]
          const wi = sign * sin[turn]
          const x = re[b] * wr - im[b] * wi
          const y = re[b] * wi + im[b] * wr
          re[b] = re[a] - x; im[b] = im[a] - y
          re[a] += x; im[a] += y
        }
      }
    }
    if (inverse) for (let index = 0; index < size; index += 1) { re[index] /= size; im[index] /= size }
  }
}

export function crossSpectrum(re: Samples, im: Samples): [Float64Array, Float64Array] {
  const size = re.length
  const crossRe = new Float64Array(size)
  const crossIm = new Float64Array(size)
  for (let index = 0; index < size; index += 1) {
    const mirror = (size - index) % size
    const firstRe = (re[index] + re[mirror]) / 2
    const firstIm = (im[index] - im[mirror]) / 2
    const secondRe = (im[index] + im[mirror]) / 2
    const secondIm = (re[mirror] - re[index]) / 2
    crossRe[index] = firstRe * secondRe + firstIm * secondIm
    crossIm[index] = firstIm * secondRe - firstRe * secondIm
  }
  return [crossRe, crossIm]
}
