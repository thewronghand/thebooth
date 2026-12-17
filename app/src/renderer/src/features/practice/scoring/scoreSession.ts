import { HOP_SECONDS } from './pitch'
import { SongScore, type ScoreNote, type SungFrame } from './score'
import { SungTrail, TRAIL_SECONDS } from './trail'
import { voiceLag } from './voiceLag'

const CHECK_FRAMES = Math.round(5 / HOP_SECONDS)
const SAME_LAG_SECONDS = 0.03

export class ScoreSession {
  score: SongScore
  trail: SungTrail
  private readonly sung: SungFrame[] = []
  private lag = 0

  constructor(private readonly notes: readonly ScoreNote[], private readonly duration: number, readonly since: number, private readonly followsVoice: boolean) {
    this.score = new SongScore(notes, duration)
    this.trail = new SungTrail(notes)
  }

  sing(frame: SungFrame): void {
    if (this.followsVoice) {
      this.sung.push(frame)
      if (this.sung.length % CHECK_FRAMES === 0 && this.follow()) return
    }
    this.add(frame)
  }
  private follow(): boolean {
    const lag = voiceLag(this.sung, this.notes)
    if (lag === null || Math.abs(lag - this.lag) < SAME_LAG_SECONDS) return false
    this.lag = lag
    this.score = new SongScore(this.notes, this.duration)
    this.trail = new SungTrail(this.notes)
    const recent = this.sung.length - TRAIL_SECONDS / HOP_SECONDS
    this.sung.forEach((frame, index) => this.add(frame, index >= recent))
    return true
  }
  private add(frame: SungFrame, drawn = true): void {
    const placed = { ...frame, position: frame.position - this.lag }
    this.score.sing(placed)
    if (drawn) this.trail.add(placed)
  }
}
