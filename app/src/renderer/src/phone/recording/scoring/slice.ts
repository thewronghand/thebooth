export function sliceOf(sound: Float32Array, from: number, until: number): Float32Array<ArrayBuffer> {
  const part = new Float32Array(until - from)
  const first = Math.max(0, from)
  const last = Math.min(sound.length, until)
  if (last > first) part.set(sound.subarray(first, last), first - from)
  return part
}
