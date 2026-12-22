import { useRef, useState, type RefObject } from 'react'
import { useReleaseEffect } from '@/hooks/useReleaseEffect'
import type { PracticeEngine } from './engine/practiceEngine'
import { computerMics, MIC_LOST, micFailure, MicInput, type MicCatalog } from './mic/micInput'
import { readMic, writeMic, type MicMemory } from './mic/micMemory'
import { timeout } from '@/lib/scheduler'
import { SteadyDelay } from './mic/steadyDelay'
import { readNumbers, writeNumber } from './mic/numberMemory'
import { SOUND_SECONDS, type RecordedSound } from './mic/messages'
import type { PitchFrame } from './scoring/pitch'
import { ScoreSession } from './scoring/scoreSession'

export interface MicTrial { finish: AbortSignal; cancel: AbortSignal; onRecord: () => void; onLevel: (level: number) => void; onReplay: () => void }
export type MicState = 'off' | 'opening' | 'on' | 'lost'

export const NO_NOTES = '점수를 매길 음표가 없습니다.'
const SETTLE_SECONDS = 0.1
const MEASURED_KEY = 'thebooth.mic.measured.v1'
const CALIBRATED_KEY = 'thebooth.mic.calibrated.v1'
const GROUP_CHANGE_SECONDS = 0.05
const TONE_NOT_HEARD = '시험음이 마이크에 들리지 않았습니다. 이어폰을 마이크에 더 가까이 대고 소리를 키운 뒤 다시 해 주세요.'

function newSession(engine: PracticeEngine, { followsVoice }: MicCatalog): ScoreSession {
  const notes = engine.notes.map(([start, end, midi]) => ({ start, end, midi }))
  return new ScoreSession(notes, engine.duration, engine.context.currentTime, followsVoice)
}

export function useScoring(engine: RefObject<PracticeEngine | null>, pause: () => void, onSound?: (sound: RecordedSound, delay: number, route?: string) => void, mics: MicCatalog = computerMics) {
  const [memory, setMemory] = useState(readMic)
  const [state, setState] = useState<MicState>('off')
  const [error, setError] = useState<string | null>(null)
  const [score, setScore] = useState<number | null>(null)
  const input = useRef<MicInput | null>(null)
  const opening = useRef<AbortController | null>(null)
  const turning = useRef<Promise<void>>(Promise.resolve())
  const session = useRef<ScoreSession | null>(null)
  const latency = useRef(memory.latency)
  const [steady] = useState(() => new SteadyDelay())
  const [measured] = useState(() => new SteadyDelay())
  const remembered = useRef(mics.measuresInput ? readNumbers(MEASURED_KEY) : {})
  const group = useRef({ delay: Number.NaN, index: 0 })

  function delayNow(): number {
    const mic = input.current
    if (!mic || !engine.current) return 0
    const calibrated = latency.current[mics.latencyKey(mic.deviceId)]
    if (calibrated !== undefined) return steady.at(engine.current.context.outputLatency) + calibrated
    const missed = mics.missedOutput(engine.current.context.outputLatency)
    const known = mic.measuredDelay ?? remembered.current[mics.latencyKey(mic.deviceId)]
    if (known !== undefined) return measured.at(known) + missed
    return steady.at(engine.current.context.outputLatency) + missed + mic.latency
  }
  function routeNow(): string | undefined {
    if (!mics.followsVoice || !input.current) return undefined
    const delay = delayNow()
    if (!(Math.abs(delay - group.current.delay) <= GROUP_CHANGE_SECONDS)) group.current = { delay, index: group.current.index + 1 }
    return `${mics.latencyKey(input.current.deviceId)} ${group.current.index}`
  }
  function hear({ time, midi }: PitchFrame): void {
    const current = engine.current
    const target = session.current
    if (!current || !input.current || !target) return
    const moment = time - delayNow()
    if (moment < target.since) return
    const heard = current.heardAt(moment)
    if (!heard) return
    target.sing({ ...heard, midi }, routeNow())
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
        onSound: (sound) => { if (input.current) onSound?.(sound, delayNow(), routeNow()) },
        onLost: () => { input.current = null; onLost() },
        onDelay: (seconds) => {
          if (!input.current) return
          const key = mics.latencyKey(input.current.deviceId)
          remembered.current = { ...remembered.current, [key]: seconds }
          writeNumber(MEASURED_KEY, key, seconds)
        }
      }, asked, mics)
      input.current = mic
      return mic
    } catch (reason) {
      if (asked.aborted) return null
      throw reason
    } finally { if (opening.current === controller) opening.current = null }
  }
  function turnOn(device: string): Promise<void> {
    turning.current = start(device)
    return turning.current
  }
  async function start(device: string): Promise<void> {
    if (!engine.current) return
    if (engine.current.notes.length === 0) { setError(NO_NOTES); return }
    session.current ??= newSession(engine.current, mics)
    setError(null)
    setState('opening')
    try { if (await open(device, () => { setState('lost'); setError(MIC_LOST) })) setState('on') } catch (reason) { setState('off'); setError(micFailure(reason, mics)) }
  }
  function lastSoundSeconds(): number { return delayNow() + SOUND_SECONDS + SETTLE_SECONDS }
  function lastSound(tailSeconds = 0): Promise<void> {
    return input.current ? new Promise((resolve) => { timeout(resolve, (lastSoundSeconds() + tailSeconds) * 1000) }) : Promise.resolve()
  }
  function turnOff(): void { release(); setState('off'); setError(null) }
  function reset(): void {
    if (!engine.current || !session.current) return
    session.current = newSession(engine.current, mics)
    setScore(null)
  }
  function remember(next: MicMemory): void { setMemory(next); writeMic(next); latency.current = next.latency }
  function choose(device: string): void {
    remember({ ...memory, device })
    setError(null)
    if (state === 'on' || state === 'opening') void turnOn(device)
  }
  async function withMic<T>(signal: AbortSignal, run: (mic: MicInput, context: AudioContext) => Promise<T>): Promise<T | { failure: string } | null> {
    const current = engine.current
    if (!current) return null
    if (opening.current && state !== 'opening') turnOff()
    let borrowed: MicInput | null = null
    pause()
    try {
      if (opening.current) await turning.current
      if (signal.aborted) return null
      if (input.current && current.heardAt(current.context.currentTime - lastSoundSeconds())) await lastSound()
      if (signal.aborted) return null
      if (!input.current) borrowed = await open(memory.device, () => {}, signal)
      const mic = borrowed ?? input.current
      if (!mic || signal.aborted) return null
      return await run(mic, current.context)
    } catch (reason) {
      return signal.aborted ? null : { failure: micFailure(reason, mics) }
    } finally {
      borrowed?.stop()
      if (borrowed && input.current === borrowed) input.current = null
    }
  }
  function calibrate(signal: AbortSignal, onTone: (count: number) => void): Promise<{ seconds: number } | { failure: string } | null> {
    return withMic(signal, async (mic, context) => {
      const seconds = await mic.measureRoundTrip(signal, onTone)
      if (seconds === null) return { failure: TONE_NOT_HEARD }
      remember({ ...memory, latency: { ...memory.latency, [mics.latencyKey(mic.deviceId)]: seconds - steady.renew(context.outputLatency) } })
      writeNumber(CALIBRATED_KEY, mics.latencyKey(mic.deviceId), seconds)
      return { seconds }
    })
  }
  async function calibratedSeconds(device: string): Promise<number | null> {
    const key = mics.latencyKey(await mics.chosenId(device))
    return key in latency.current ? readNumbers(CALIBRATED_KEY)[key] ?? null : null
  }
  async function tryMic({ finish, cancel, onRecord, onLevel, onReplay }: MicTrial): Promise<string | null> {
    const result = await withMic(cancel, async (mic) => {
      onRecord()
      const samples = await mic.record(AbortSignal.any([finish, cancel]), onLevel)
      if (cancel.aborted) return null
      onReplay()
      await mic.replay(samples, cancel)
      return null
    })
    return result?.failure ?? null
  }

  return { state, error, score, session, device: memory.device, turnOn: () => turnOn(memory.device), turnOff, lastSound, toggle: () => { if (state === 'on' || state === 'opening') turnOff(); else void turnOn(memory.device) }, reset, choose, calibrate, calibratedSeconds, tryMic, listMics: mics.list }
}
