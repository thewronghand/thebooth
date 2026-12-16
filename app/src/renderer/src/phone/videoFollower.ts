const PAUSED_TOLERANCE_SECONDS = 0.08
const DRIFT_SECONDS = 0.08
const ALIGNED_SECONDS = 0.02
const SEEK_SECONDS = 1
const LONGEST_LEAD_SECONDS = 5
const CATCH_UP = 1.15
const FALL_BACK = 0.85

type Player = Pick<HTMLVideoElement, 'currentTime' | 'playbackRate' | 'seeking'>

export function createVideoFollower() {
  let lead = 0
  let landing = false

  return (player: Player, time: number, playing: boolean): void => {
    if (player.seeking) return
    const behind = time - player.currentTime
    if (!playing) {
      landing = false
      player.playbackRate = 1
      if (Math.abs(behind) > PAUSED_TOLERANCE_SECONDS) player.currentTime = time
      return
    }
    if (landing) {
      landing = false
      lead = Math.max(0, Math.min(LONGEST_LEAD_SECONDS, lead + behind))
    }
    if (Math.abs(behind) > SEEK_SECONDS) {
      landing = true
      player.playbackRate = 1
      player.currentTime = time + lead
      return
    }
    if (Math.abs(behind) > DRIFT_SECONDS) player.playbackRate = behind > 0 ? CATCH_UP : FALL_BACK
    else if (Math.abs(behind) < ALIGNED_SECONDS) player.playbackRate = 1
  }
}
