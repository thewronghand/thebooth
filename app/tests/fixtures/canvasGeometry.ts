export class Trace {
  readonly moves: unknown[][] = []
  addPath(path: Trace, by: Matrix) { this.moves.push(['addPath', path, by]) }
}
for (const name of ['moveTo', 'lineTo', 'quadraticCurveTo', 'closePath', 'arc', 'ellipse', 'rect', 'roundRect']) {
  Object.defineProperty(Trace.prototype, name, { value(this: Trace, ...args: unknown[]) { this.moves.push([name, ...args]) } })
}

export class Matrix {
  constructor(readonly a = 1, readonly b = 0, readonly c = 0, readonly d = 1, readonly e = 0, readonly f = 0) {}
  get isIdentity() { return this.a === 1 && this.b === 0 && this.c === 0 && this.d === 1 && this.e === 0 && this.f === 0 }
  multiply(by: Matrix) { const { a, b, c, d, e, f } = this; return new Matrix(a * by.a + c * by.b, b * by.a + d * by.b, a * by.c + c * by.d, b * by.c + d * by.d, a * by.e + c * by.f + e, b * by.e + d * by.f + f) }
  translate(x: number, y: number) { return this.multiply(new Matrix(1, 0, 0, 1, x, y)) }
  scale(x: number, y: number) { return this.multiply(new Matrix(x, 0, 0, y)) }
  rotate(degrees: number) { const turn = degrees * Math.PI / 180; return this.multiply(new Matrix(Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn))) }
  inverse() { const { a, b, c, d, e, f } = this; const size = a * d - b * c; return new Matrix(d / size, -b / size, -c / size, a / size, (c * f - d * e) / size, (b * e - a * f) / size) }
  translateSelf(x: number, y: number) { return this.translate(x, y) }
  scaleSelf(x: number, y: number) { return this.scale(x, y) }
  rotateSelf(degrees: number) { return this.rotate(degrees) }
}
