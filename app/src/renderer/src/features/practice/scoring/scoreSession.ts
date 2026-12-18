import { HOP_SECONDS } from './pitch'
import { SongScore, type ScoreNote, type SungFrame } from './score'
import { SungTrail, TRAIL_SECONDS } from './trail'
import { voiceLag } from './voiceLag'

const CHECK_FRAMES = Math.round(5 / HOP_SECONDS)
const SAME_LAG_SECONDS = 0.03

interface Route { sung: SungFrame[]; lag: number }

export class ScoreSession {
  score: SongScore
  trail: SungTrail
  private readonly sung: { frame: SungFrame; route: Route }[] = []
  private readonly routes = new Map<string, Route>()

  constructor(private readonly notes: readonly ScoreNote[], private readonly duration: number, readonly since: number, private readonly followsVoice: boolean) {
    this.score = new SongScore(notes, duration)
    this.trail = new SungTrail(notes)
  }

  sing(frame: SungFrame, name = ''): void {
    if (!this.followsVoice) { this.add(frame, 0); return }
    const route = this.routes.get(name) ?? { sung: [], lag: 0 }
    this.routes.set(name, route)
    this.sung.push({ frame, route })
    route.sung.push(frame)
    if (route.sung.length % CHECK_FRAMES === 0 && this.follow(route)) return
    this.add(frame, route.lag)
  }
  private follow(route: Route): boolean {
    const lag = voiceLag(route.sung, this.notes)
    if (lag === null || Math.abs(lag - route.lag) < SAME_LAG_SECONDS) return false
    route.lag = lag
    this.score = new SongScore(this.notes, this.duration)
    this.trail = new SungTrail(this.notes)
    const recent = this.sung.length - TRAIL_SECONDS / HOP_SECONDS
    this.sung.forEach(({ frame, route: { lag: late } }, index) => this.add(frame, late, index >= recent))
    return true
  }
  private add(frame: SungFrame, lag: number, drawn = true): void {
    const placed = { ...frame, position: frame.position - lag }
    this.score.sing(placed)
    if (drawn) this.trail.add(placed)
  }
}
