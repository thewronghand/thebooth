import { dividedEnd, repeatStart } from '@/features/editor/live/noteGap'
import { noteRange } from '@/features/editor/live/scene'
import { HOP_SECONDS } from './scoring/pitch'
import { isHit } from './scoring/score'
import type { ScoreSession } from './scoring/scoreSession'

const VISIBLE_SECONDS = 8
const NOW_AT = 0.3
const PADDING_SEMITONES = 2
const REPEAT_GAP = 2
const MIN_REPEAT_WIDTH = 4
const COLORS = { hit: '#86e0a8', miss: '#ffab70' }

export interface PitchBarLook { coming: string; now: string; sung: string; square: boolean }

type Context = CanvasRenderingContext2D

function cross(context: Context, x: number, y: number, size: number): void {
  context.beginPath()
  context.moveTo(x - size, y - size); context.lineTo(x + size, y + size)
  context.moveTo(x + size, y - size); context.lineTo(x - size, y + size)
  context.stroke()
}

export function paintPitchBars(context: Context, width: number, height: number, { score, trail }: ScoreSession, position: number, look: PitchBarLook): void {
  context.clearRect(0, 0, width, height)
  const [low, high] = noteRange(score.notes)
  const row = height / (high - low + 2 * PADDING_SEMITONES)
  const thick = Math.max(6, Math.min(14, row * 0.9))
  const across = (time: number) => (time - position) / VISIBLE_SECONDS * width + width * NOW_AT
  const down = (midi: number) => Math.max(thick / 2 + 1, Math.min(height - thick / 2 - 1, height - (midi - low + PADDING_SEMITONES) * row))
  const corner = look.square ? 0 : thick / 2
  context.lineCap = look.square ? 'butt' : 'round'
  context.lineJoin = look.square ? 'bevel' : 'round'
  score.notes.forEach((note, index) => {
    const left = across(note.start)
    const right = across(note.end)
    if (right < 0 || left > width) return
    const result = note.end <= position ? score.results[index] : null
    const middle = down(note.midi)
    const next = score.notes[index + 1]
    const repeat = across(repeatStart([note.start, note.end, note.midi], next && [next.start, next.end, next.midi]))
    const long = dividedEnd(0, Math.max(thick, right - left - 1), repeat - left, REPEAT_GAP, MIN_REPEAT_WIDTH)
    context.beginPath()
    if (result && !isHit(result)) {
      context.strokeStyle = COLORS.miss
      context.lineWidth = 2
      context.roundRect(left + 1, middle - thick / 2 + 1, long - 2, thick - 2, corner)
      context.stroke()
      context.lineWidth = 3
      cross(context, left + long / 2, middle, thick * 0.6)
      return
    }
    context.fillStyle = result ? COLORS.hit : look.coming
    context.roundRect(left, middle - thick / 2, long, thick, corner)
    context.fill()
  })
  context.strokeStyle = look.now
  context.lineWidth = 2
  context.beginPath(); context.moveTo(width * NOW_AT, 0); context.lineTo(width * NOW_AT, height); context.stroke()
  context.strokeStyle = look.sung
  context.lineWidth = 3
  context.beginPath()
  let previous: { position: number; midi: number } | null = null
  for (const { position: at, midi } of trail.points) {
    if (midi === null) { previous = null; continue }
    const joined = previous !== null && at - previous.position < HOP_SECONDS * 3 && Math.abs(midi - previous.midi) < 3
    if (joined) context.lineTo(across(at), down(midi))
    else context.moveTo(across(at), down(midi))
    previous = { position: at, midi }
  }
  context.stroke()
}
