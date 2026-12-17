import { useRef, useState, type RefObject } from 'react'
import { useReleaseEffect } from '@/hooks/useReleaseEffect'
import type { PracticeEngine } from './engine/practiceEngine'
import { computerMics, MIC_LOST, micFailure, MicInput, type MicCatalog } from './mic/micInput'
import { readMic, writeMic, type MicMemory } from './mic/micMemory'
import { timeout } from '@/lib/scheduler'
import { SteadyDelay } from './mic/steadyDelay'
import { SOUND_SECONDS, type RecordedSound } from './mic/messages'
import type { PitchFrame } from './scoring/pitch'
import { SongScore } from './scoring/score'
import { SungTrail } from './scoring/trail'

export interface ScoreSession { score: SongScore; trail: SungTrail; since: number }
export type MicState = 'off' | 'opening' | 'on' | 'lost'

export const NO_NOTES = '점수를 매길 음표가 없습니다.'
const SETTLE_SECONDS = 0.1
const TONE_NOT_HEARD = '시험음이 마이크에 들리지 않았습니다. 이어폰을 마이크에 더 가까이 대고 소리를 키운 뒤 다시 해 주세요.'

function newSession(engine: PracticeEngine): ScoreSession {
  const notes = engine.notes.map(([start, end, midi]) => ({ start, end, midi }))
  return { score: new SongScore(notes, engine.duration), trail: new SungTrail(notes), since: engine.context.currentTime }
}

export function useScoring(engine: RefObject<PracticeEngine | null>, pause: () => void, onSound?: (sound: RecordedSound, delay: number) => void, mics: MicCatalog = computerMics) {
  const [memory, setMemory] = useState(readMic)
  const [state, setState] = useState<MicState>('off')
  const [error, setError] = useState<string | null>(null)
  const [score, setScore] = useState<number | null>(null)
  const input = useRef<MicInput | null>(null)
  const opening = useRef<AbortController | null>(null)
  const session = useRef<ScoreSession | null>(null)
  const latency = useRef(memory.latency)
  const [steady] = useState(() => new SteadyDelay())

  function delayNow(): number {
    const mic = input.current
    return mic && engine.current ? steady.at(engine.current.context.outputLatency) + (latency.current[mics.latencyKey(mic.deviceId)] ?? mic.latency) : 0
  }
  function hear({ time, midi }: PitchFrame): void {
    const current = engine.current
    const target = session.current
    if (!current || !input.current || !target) return
    const moment = time - delayNow()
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

  async function open(device: string, onLost: () => void, signal?: AbortSignal): Promise<MicInput | null> {
    const current = engine.current
    if (!current) return null
    release()
    const controller = new AbortController()
    const asked = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal
    opening.current = controller
    try {
      const mic = await MicInput.open(current.context, current.output, device, {
        onFrame: hear,
        onSound: (sound) => { if (input.current) onSound?.(sound, delayNow()) },
        onLost: () => { input.current = null; onLost() }
      }, asked, mics)
      input.current = mic
      return mic
    } catch (reason) {
      if (asked.aborted) return null
      throw reason
    } finally { if (opening.current === controller) opening.current = null }
  }
  async function turnOn(device: string): Promise<void> {
    if (!engine.current) return
    if (engine.current.notes.length === 0) { setError(NO_NOTES); return }
    session.current ??= newSession(engine.current)
    setError(null)
    setState('opening')
    try { if (await open(device, () => { setState('lost'); setError(MIC_LOST) })) setState('on') } catch (reason) { setState('off'); setError(micFailure(reason, mics)) }
  }
  function lastSound(): Promise<void> {
    return input.current ? new Promise((resolve) => { timeout(resolve, (delayNow() + SOUND_SECONDS + SETTLE_SECONDS) * 1000) }) : Promise.resolve()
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
    setError(null)
    if (state === 'on' || state === 'opening') void turnOn(device)
  }
  async function calibrate(signal: AbortSignal): Promise<{ seconds: number } | { failure: string } | null> {
    const current = engine.current
    if (!current) return null
    if (opening.current) turnOff()
    let borrowed: MicInput | null = null
    pause()
    try {
      if (!input.current) borrowed = await open(memory.device, () => {}, signal)
      const mic = borrowed ?? input.current
      if (!mic || signal.aborted) return null
      const seconds = await mic.measureRoundTrip(signal)
      if (seconds === null) return { failure: TONE_NOT_HEARD }
      remember({ ...memory, latency: { ...memory.latency, [mics.latencyKey(mic.deviceId)]: seconds - steady.renew(current.context.outputLatency) } })
      return { seconds }
    } catch (reason) {
      return signal.aborted ? null : { failure: micFailure(reason, mics) }
    } finally {
      borrowed?.stop()
      if (borrowed && input.current === borrowed) input.current = null
    }
  }

  return { state, error, score, session, device: memory.device, turnOn: () => turnOn(memory.device), turnOff, lastSound, toggle: () => { if (state === 'on' || state === 'opening') turnOff(); else void turnOn(memory.device) }, reset, choose, calibrate, listMics: mics.list }
}
