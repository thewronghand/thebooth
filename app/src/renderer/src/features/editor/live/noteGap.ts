type Sounding = readonly [start: number, end: number, midi: number]

const OVERLAP_SECONDS = 1e-6

export function repeatStart([, end, midi]: Sounding, next: Sounding | undefined): number {
  return next && next[2] === midi && next[0] >= end - OVERLAP_SECONDS ? next[0] : Infinity
}

export function repeatStarts<Tone extends Sounding>(tones: readonly Tone[]): Map<Tone, number> {
  const upcoming = new Map<number, Tone>()
  const found = new Map<Tone, number>()
  for (let index = tones.length - 1; index >= 0; index--) {
    const tone = tones[index]
    found.set(tone, repeatStart(tone, upcoming.get(tone[2])))
    upcoming.set(tone[2], tone)
  }
  return found
}

export function dividedEnd(from: number, to: number, next: number, gap: number, least: number): number {
  return Math.min(to, Math.max(from + least, next - gap))
}
