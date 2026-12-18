import { readNumbers, writeNumber } from '@/features/practice/mic/numberMemory'
import { stage, type MeasuredDelay, type OutputDelay } from '@/phone/native'

const MEMORY_KEY = 'thebooth.phone.output-delay.v1'
const SPEAKER = ''
const CHROMIUM_ON_SPEAKER = '#chromium'
const STORED_CHANGE = 0.01
const LOGGED_CHANGE = 0.02

export function missedOutput({ route, speaker }: OutputDelay): number {
  return route === undefined || speaker === undefined ? 0 : Math.max(0, route - speaker)
}

const shown = (seconds: number | undefined) => seconds === undefined ? '모름' : `${seconds.toFixed(3)}초`

export class MissedOutput {
  private value = 0
  private output: string | null = null
  private speaker: number | undefined = undefined
  private route: number | undefined = undefined
  private logged: number | null = null
  private askingSpeaker = false
  private chromiumOnSpeaker: number | undefined = readNumbers(MEMORY_KEY)[CHROMIUM_ON_SPEAKER]

  /** 웹뷰 outputLatency에 더할 몫. 웹뷰가 블루투스 지연을 세어 outputLatency가 이미 크면 그만큼 덜 더한다. */
  extra(outputLatency: number): number {
    if (this.output === SPEAKER) { this.rememberChromium(outputLatency); return 0 }
    return this.chromiumOnSpeaker === undefined || this.value === 0 ? 0 : Math.max(0, this.chromiumOnSpeaker + this.value - outputLatency)
  }

  follow(output: string): void {
    if (output === this.output) return
    const known = readNumbers(MEMORY_KEY)
    this.output = output
    this.speaker = known[SPEAKER]
    this.route = undefined
    this.logged = null
    this.value = output === SPEAKER ? 0 : known[output] ?? 0
    stage.watchOutputDelay().catch(() => { if (this.output === output) this.output = null })
    if (output !== SPEAKER && this.speaker === undefined) this.askSpeaker()
  }
  heard({ seconds }: MeasuredDelay): void {
    const { output } = this
    if (output === null) return
    this.route = seconds
    if (output === SPEAKER) this.rememberSpeaker(seconds)
    this.update(output)
  }
  stop(): void {
    this.output = null
    stage.stopOutputDelay().catch(() => {})
  }

  private askSpeaker(): void {
    if (this.askingSpeaker) return
    this.askingSpeaker = true
    stage.speakerDelay().then(({ seconds }) => {
      if (seconds === undefined) return
      this.rememberSpeaker(seconds)
      if (this.output !== null) this.update(this.output)
    }, () => {}).finally(() => { this.askingSpeaker = false })
  }
  private rememberChromium(outputLatency: number): void {
    if (outputLatency <= 0) return
    if (this.chromiumOnSpeaker !== undefined && Math.abs(outputLatency - this.chromiumOnSpeaker) <= STORED_CHANGE) return
    this.chromiumOnSpeaker = outputLatency
    writeNumber(MEMORY_KEY, CHROMIUM_ON_SPEAKER, outputLatency)
  }
  private rememberSpeaker(seconds: number): void {
    this.speaker = seconds
    writeNumber(MEMORY_KEY, SPEAKER, seconds)
  }
  private update(output: string): void {
    if (this.route === undefined || this.speaker === undefined) return
    this.value = missedOutput({ route: this.route, speaker: this.speaker })
    if (output !== SPEAKER) writeNumber(MEMORY_KEY, output, this.value)
    if (this.logged !== null && Math.abs(this.value - this.logged) <= LOGGED_CHANGE) return
    this.logged = this.value
    console.info(`[recording] 네이티브 출력 지연 지금 경로 ${shown(this.route)}, 폰 스피커 ${shown(this.speaker)}, 차이 ${this.value.toFixed(3)}초, 폰 스피커일 때 웹뷰 outputLatency ${shown(this.chromiumOnSpeaker)}`)
  }
}
