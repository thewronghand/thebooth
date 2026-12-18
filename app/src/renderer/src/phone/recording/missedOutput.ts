import { readNumbers, writeNumber } from '@/features/practice/mic/numberMemory'
import { stage, type OutputDelay } from '@/phone/native'

const MEMORY_KEY = 'thebooth.phone.output-delay.v1'
const SPEAKER = ''

export function missedOutput({ route, speaker }: OutputDelay): number {
  return route === undefined || speaker === undefined ? 0 : Math.max(0, route - speaker)
}

const shown = (seconds: number | undefined) => seconds === undefined ? '모름' : `${seconds.toFixed(3)}초`

export class MissedOutput {
  private value = 0
  private asked = 0
  private measuredFor: string | null = null
  private speaker: number | undefined = undefined

  get seconds(): number { return this.value }

  follow(output: string): void {
    if (output === this.measuredFor) return
    const known = readNumbers(MEMORY_KEY)
    this.measuredFor = output
    this.speaker = known[SPEAKER]
    this.value = output === SPEAKER ? 0 : known[output] ?? 0
    this.asked += 1
    const ask = this.asked
    stage.outputDelay({ speaker: this.speaker === undefined }).then((delay) => {
      if (ask !== this.asked) return
      if (delay.speaker !== undefined) { this.speaker = delay.speaker; writeNumber(MEMORY_KEY, SPEAKER, delay.speaker) }
      if (delay.route === undefined) return
      this.value = missedOutput({ route: delay.route, speaker: this.speaker })
      if (this.speaker !== undefined && output !== SPEAKER) writeNumber(MEMORY_KEY, output, this.value)
      console.info(`[recording] 네이티브 출력 지연 지금 경로 ${shown(delay.route)}, 폰 스피커 ${shown(this.speaker)}, 보정 ${this.value.toFixed(3)}초`)
    }, () => { if (ask === this.asked) this.measuredFor = null })
  }
  stop(): void {
    this.asked += 1
    this.measuredFor = null
    stage.stopOutputDelay().catch(() => {})
  }
}
