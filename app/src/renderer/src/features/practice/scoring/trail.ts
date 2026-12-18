import { HOP_SECONDS } from './pitch'
import { foldNear, type ScoreNote, type SungFrame } from './score'

export const TRAIL_SECONDS = 10

export interface SungPoint { position: number; midi: number | null }

export class SungTrail {
  points: readonly SungPoint[] = []

  constructor(private readonly notes: readonly ScoreNote[]) {}

  add({ position, semitones, midi }: SungFrame): void {
    const kept = this.points.filter((point) => point.position < position - HOP_SECONDS / 2 && point.position > position - TRAIL_SECONDS)
    this.points = [...kept, { position, midi: midi === null ? null : foldNear(midi - semitones, this.nearest(position)) }]
  }
  private nearest(position: number): number {
    const distance = ({ start, end }: ScoreNote) => Math.max(start - position, position - end, 0)
    return this.notes.reduce((best, note) => distance(note) < distance(best) ? note : best).midi
  }
}
