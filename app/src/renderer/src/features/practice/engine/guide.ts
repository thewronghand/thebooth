export type GuideNote = readonly [start: number, end: number, midi: number]

const ATTACK_SECONDS = 0.01
const RELEASE_SECONDS = 0.05
const REPEAT_FADE_SECONDS = 0.02
const ACTIVE_THRESHOLD = 1e-4
const SECOND_HARMONIC = 0.3
const THIRD_HARMONIC = 0.12

function repeats([, to, midi]: GuideNote, next: GuideNote | undefined): next is GuideNote {
  return next !== undefined && next[2] === midi && next[0] - to <= RELEASE_SECONDS
}

function addNote(out: Float32Array, note: GuideNote, next: GuideNote | undefined, semitones: number, sampleRate: number): void {
  const [from, to, midi] = note
  const start = Math.trunc(from * sampleRate)
  const repeated = repeats(note, next)
  const count = Math.min(out.length, Math.trunc((repeated ? next[0] : to + RELEASE_SECONDS) * sampleRate)) - start
  const fade = repeated ? Math.min(Math.trunc(REPEAT_FADE_SECONDS * sampleRate), Math.trunc(count / 2)) : 0
  const attack = Math.trunc(ATTACK_SECONDS * sampleRate)
  const held = Math.trunc((to - from) * sampleRate)
  const step = 2 * Math.PI * 440 * 2 ** ((midi + semitones - 69) / 12) / sampleRate
  const turnSin = Math.sin(step)
  const turnCos = Math.cos(step)
  let sin = 0
  let cos = 1
  for (let index = 0; index < count; index += 1) {
    const second = 2 * sin * cos
    const third = sin * (3 - 4 * sin * sin)
    let level = index < attack ? index / (attack - 1) : 1
    if (repeated) level *= index >= count - fade && fade > 1 ? 1 - (index - count + fade) / (fade - 1) : 1
    else if (index >= held) level *= count - held > 1 ? 1 - (index - held) / (count - held - 1) : 1
    out[start + index] += Math.fround((sin + SECOND_HARMONIC * second + THIRD_HARMONIC * third) * level)
    const nextSin = sin * turnCos + cos * turnSin
    cos = cos * turnCos - sin * turnSin
    sin = nextSin
  }
}

export function synthGuide(notes: readonly GuideNote[], length: number, semitones: number, sampleRate: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(length)
  notes.forEach((note, index) => addNote(out, note, notes[index + 1], semitones, sampleRate))
  return out
}

function activeRms(guide: Float32Array, sampleAt: (index: number) => number): number {
  let sum = 0
  let count = 0
  for (let index = 0; index < guide.length; index += 1) {
    if (Math.abs(guide[index]) <= ACTIVE_THRESHOLD) continue
    const value = sampleAt(index)
    sum += value * value
    count += 1
  }
  return count === 0 ? 0 : Math.sqrt(sum / count)
}

export function guideReferenceLevel(notes: readonly GuideNote[], vocals: readonly Float32Array[], sampleRate: number): number {
  const guide = synthGuide(notes, vocals[0].length, 0, sampleRate)
  return activeRms(guide, (index) => {
    let sum = 0
    for (const channel of vocals) sum += channel[index]
    return sum / vocals.length
  })
}

export function guideTrack(notes: readonly GuideNote[], length: number, semitones: number, sampleRate: number, referenceLevel: number): Float32Array<ArrayBuffer> {
  const guide = synthGuide(notes, length, semitones, sampleRate)
  const level = activeRms(guide, (index) => guide[index])
  const gain = level === 0 ? 0 : referenceLevel / level
  for (let index = 0; index < guide.length; index += 1) guide[index] *= gain
  return guide
}
