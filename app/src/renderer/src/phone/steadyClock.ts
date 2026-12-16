const SETTLE_SECONDS = 1
const JUMP_SECONDS = 0.25

export function createSteadyClock() {
  let last: { at: number; time: number; origin: number; settled: number } | null = null

  return (heard: number, now: number, playing: boolean): number => {
    if (!playing) { last = null; return heard }
    const elapsed = last ? now - last.at : 0
    const expected = last ? last.time + elapsed : heard
    if (!last || Math.abs(heard - expected) > JUMP_SECONDS || (last.settled === 0 && heard === last.origin)) {
      last = { at: now, time: heard, origin: heard, settled: 0 }
      return heard
    }
    const settled = Math.min(SETTLE_SECONDS, last.settled + elapsed)
    const time = settled > 0 ? expected + (heard - expected) * elapsed / settled : expected
    last = { ...last, at: now, time, settled }
    return time
  }
}
