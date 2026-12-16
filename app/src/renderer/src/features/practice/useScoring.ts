import { useRef, useState, type RefObject } from 'react'
import { useReleaseEffect } from '@/hooks/useReleaseEffect'
import type { PracticeEngine } from './engine/practiceEngine'
import { micFailure, MicInput } from './mic/micInput'
import { readMic, writeMic, type MicMemory } from './mic/micMemory'
import type { PitchFrame } from './scoring/pitch'
import { SongScore } from './scoring/score'
import { SungTrail } from './scoring/trail'

export interface ScoreSession { score: SongScore; trail: SungTrail; since: number }
export type MicState = 'off' | 'opening' | 'on' | 'lost'

export const NO_NOTES = '점수를 매길 음표가 없습니다.'
const LOST = '마이크 연결이 끊겼습니다. 다시 연결한 뒤 마이크를 켜 주세요.'
const TONE_NOT_HEARD = '시험음이 마이크에 들리지 않았습니다. 이어폰을 마이크에 더 가까이 대고 소리를 키운 뒤 다시 해 주세요.'

function newSession(engine: PracticeEngine): ScoreSession {
  const notes = engine.notes.map(([start, end, midi]) => ({ start, end, midi }))
  return { score: new SongScore(notes), trail: new SungTrail(notes), since: engine.context.currentTime }
}

export function useScoring(engine: RefObject<PracticeEngine | null>, pause: () => void) {
  const [memory, setMemory] = useState(readMic)
  const [state, setState] = useState<MicState>('off')
  const [error, setError] = useState<string | null>(null)
  const [score, setScore] = useState<number | null>(null)
  const input = useRef<MicInput | null>(null)
  const opening = useRef<AbortController | null>(null)
  const session = useRef<ScoreSession | null>(null)
  const latency = useRef(memory.latency)

  function hear({ time, midi }: PitchFrame): void {
    const current = engine.current
    const mic = input.current
    const target = session.current
    if (!current || !mic || !target) return
    const moment = time - current.context.outputLatency - (latency.current[mic.deviceId] ?? mic.latency)
    if (moment < target.since) return
    const heard = current.heardAt(moment)
    if (!heard) return
    target.score.sing({ ...heard, midi })
    target.trail.add({ ...heard, midi })
    setScore(target.score.value)
  }
  function release(): void {
    opening.current?.abort()
    opening.current = null
    input.current?.stop()
    input.current = null
  }
  useReleaseEffect(release, [])

  async function open(device: string, onLost: () => void): Promise<MicInput | null> {
    const current = engine.current
    if (!current) return null
    release()
    const controller = new AbortController()
    opening.current = controller
    try {
      const mic = await MicInput.open(current.context, device, {
        onFrame: hear,
        onLost: () => { input.current = null; onLost() }
      }, controller.signal)
      opening.current = null
      input.current = mic
      return mic
    } catch (reason) {
      if (controller.signal.aborted) return null
      opening.current = null
      throw reason
    }
  }
  async function turnOn(device: string): Promise<void> {
    if (!engine.current) return
    if (engine.current.notes.length === 0) { setError(NO_NOTES); return }
    session.current ??= newSession(engine.current)
    setError(null)
    setState('opening')
    try { if (await open(device, () => { setState('lost'); setError(LOST) })) setState('on') } catch (reason) { setState('off'); setError(micFailure(reason)) }
  }
  function turnOff(): void { release(); setState('off'); setError(null) }
  function reset(): void {
    if (!engine.current || !session.current) return
    session.current = newSession(engine.current)
    setScore(null)
  }
  function remember(next: MicMemory): void { setMemory(next); writeMic(next); latency.current = next.latency }
  function choose(device: string): void {
    remember({ ...memory, device })
    if (state === 'on' || state === 'opening') void turnOn(device)
  }
  async function calibrate(signal: AbortSignal): Promise<{ seconds: number } | { failure: string } | null> {
    const current = engine.current
    if (!current) return null
    if (opening.current) turnOff()
    const borrowed = input.current === null
    pause()
    try {
      const mic = input.current ?? await open(memory.device, () => {})
      if (!mic) return null
      const seconds = signal.aborted ? null : await mic.measureRoundTrip(signal)
      if (seconds === null) return signal.aborted ? null : { failure: TONE_NOT_HEARD }
      remember({ ...memory, latency: { ...memory.latency, [mic.deviceId]: seconds - current.context.outputLatency } })
      return { seconds }
    } catch (reason) {
      return signal.aborted ? null : { failure: micFailure(reason) }
    } finally { if (borrowed) release() }
  }

  return { state, error, score, session, device: memory.device, toggle: () => { if (state === 'on' || state === 'opening') turnOff(); else void turnOn(memory.device) }, reset, choose, calibrate }
}
