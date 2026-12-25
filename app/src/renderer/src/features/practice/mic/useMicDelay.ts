import { useRef, useState, type RefObject } from 'react'
import type { PracticeEngine } from '@/features/practice/engine/practiceEngine'
import type { MicCatalog, MicInput } from './micInput'
import { readNumbers, writeNumber } from './numberMemory'
import { SteadyDelay } from './steadyDelay'

const MEASURED_KEY = 'thebooth.mic.measured.v1'
const GROUP_CHANGE_SECONDS = 0.05

export function useMicDelay(engine: RefObject<PracticeEngine | null>, input: RefObject<MicInput | null>, calibrated: RefObject<Record<string, number>>, mics: MicCatalog) {
  const [steady] = useState(() => new SteadyDelay())
  const [measured] = useState(() => new SteadyDelay())
  const remembered = useRef(mics.measuresInput ? readNumbers(MEASURED_KEY) : {})
  const group = useRef({ delay: Number.NaN, index: 0 })

  function now(): number {
    const mic = input.current
    if (!mic || !engine.current) return 0
    const { outputLatency } = engine.current.context
    const key = mics.latencyKey(mic.deviceId)
    const calibration = calibrated.current[key]
    if (calibration !== undefined) return steady.at(outputLatency) + calibration
    const missed = mics.missedOutput(outputLatency)
    const known = mic.measuredDelay ?? remembered.current[key]
    if (known !== undefined) return measured.at(known) + missed
    return steady.at(outputLatency) + missed + mic.latency
  }
  function route(): string | undefined {
    if (!mics.followsVoice || !input.current) return undefined
    const delay = now()
    if (!(Math.abs(delay - group.current.delay) <= GROUP_CHANGE_SECONDS)) group.current = { delay, index: group.current.index + 1 }
    return `${mics.latencyKey(input.current.deviceId)} ${group.current.index}`
  }
  function remember(seconds: number): void {
    if (!input.current) return
    const key = mics.latencyKey(input.current.deviceId)
    remembered.current = { ...remembered.current, [key]: seconds }
    writeNumber(MEASURED_KEY, key, seconds)
  }
  return { now, route, remember, renewOutput: (outputLatency: number) => steady.renew(outputLatency) }
}
