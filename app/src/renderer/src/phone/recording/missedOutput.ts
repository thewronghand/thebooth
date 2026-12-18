import { forgetNumber, readNumbers, writeNumber } from '@/features/practice/mic/numberMemory'
import { timeout } from '@/lib/scheduler'
import { stage, type MeasuredDelay, type OutputDelay } from '@/phone/native'

const MEMORY_KEY = 'thebooth.phone.output-delay.v1'
const SPEAKER = ''
const STORED_CHANGE = 0.01
const LOGGED_CHANGE = 0.02
const CONFIRMING_REPORTS = 2
const LATENCY_SAMPLES = 50
const CONFIRMING_JUDGMENTS = 50
const OLD_CHROMIUM_KEY = '#chromium'
const RETRY_MS = 5000

export function missedOutput({ route, speaker }: OutputDelay): number {
  return route === undefined || speaker === undefined ? 0 : Math.max(0, route - speaker)
}

const shown = (seconds: number | undefined) => seconds === undefined ? '모름' : `${seconds.toFixed(3)}초`
const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const changed = (value: number, stored: number | undefined) => stored === undefined || Math.abs(value - stored) > STORED_CHANGE

export class MissedOutput {
  private value = 0
  private output: string | null = null
  private paused = false
  private speaker: number | undefined = undefined
  private route: number | undefined = undefined
  private stored: number | undefined = undefined
  private logged: number | null = null
  private askingSpeaker = false
  private onSpeakerReports = 0
  private cancelRetry = () => {}
  private latencies: number[] = []
  private missing: boolean | null = null
  private candidate: boolean | null = null
  private opposed = 0
  private pauses = 0

  constructor() { forgetNumber(MEMORY_KEY, OLD_CHROMIUM_KEY) }

  // 외부 제약: 안드로이드 웹뷰의 outputLatency는 같은 블루투스 이어폰에서도 그 지연을 셀 때와 안 셀 때가 있다.
  extra(outputLatency: number): number {
    if (this.output === SPEAKER || this.value === 0 || this.speaker === undefined) return 0
    return this.judge(outputLatency, this.route ?? this.speaker + this.value) ? this.value : 0
  }

  follow(output: string): void {
    if (output === this.output) return
    const known = readNumbers(MEMORY_KEY)
    this.output = output
    this.speaker = known[SPEAKER]
    this.stored = known[output]
    this.route = undefined
    this.logged = null
    this.value = output === SPEAKER ? 0 : known[output] ?? 0
    this.latencies = []
    this.missing = null
    this.candidate = null
    this.opposed = 0
    if (!this.paused) this.start()
  }
  heard({ seconds, speaker }: MeasuredDelay): void {
    const { output } = this
    if (output === null || this.paused) return
    this.route = seconds
    this.onSpeakerReports = speaker === true ? this.onSpeakerReports + 1 : 0
    if (this.onSpeakerReports >= CONFIRMING_REPORTS) this.rememberSpeaker(seconds)
    this.update(output)
  }
  failed(): void {
    if (this.output === null || this.paused) return
    this.cancelRetry()
    this.cancelRetry = timeout(() => { this.watch() }, RETRY_MS)
  }
  pause(): void {
    if (this.paused) return
    this.paused = true
    this.pauses += 1
    this.cancelRetry()
    if (this.output !== null) stage.stopOutputDelay().catch(() => {})
  }
  resume(): void {
    if (!this.paused) return
    this.paused = false
    if (this.output !== null) this.start()
  }
  stop(): void {
    this.output = null
    this.paused = false
    this.cancelRetry()
    stage.stopOutputDelay().catch(() => {})
  }

  private start(): void {
    this.watch()
    if (this.output !== SPEAKER && this.speaker === undefined) this.askSpeaker()
  }
  private watch(): void {
    const { output } = this
    this.cancelRetry()
    this.route = undefined
    this.onSpeakerReports = 0
    stage.watchOutputDelay().catch(() => { if (this.output === output) this.output = null })
  }
  private judge(outputLatency: number, route: number): boolean {
    this.latencies = [...this.latencies, outputLatency].slice(-LATENCY_SAMPLES)
    const missing = median(this.latencies) < route
    if (missing === this.missing) { this.opposed = 0; return missing }
    this.opposed = missing === this.candidate ? this.opposed + 1 : 1
    this.candidate = missing
    if (this.opposed >= CONFIRMING_JUDGMENTS) { this.missing = missing; this.opposed = 0 }
    return this.missing === true
  }
  private askSpeaker(): void {
    if (this.askingSpeaker) return
    this.askingSpeaker = true
    const pauses = this.pauses
    stage.speakerDelay().then(({ seconds }) => {
      if (seconds === undefined) return
      this.rememberSpeaker(seconds)
      if (this.output !== null) this.update(this.output)
    }, () => {}).finally(() => {
      this.askingSpeaker = false
      if (pauses !== this.pauses && !this.paused && this.output !== null && this.output !== SPEAKER && this.speaker === undefined) this.askSpeaker()
    })
  }
  private rememberSpeaker(seconds: number): void {
    if (!changed(seconds, this.speaker)) return
    this.speaker = seconds
    writeNumber(MEMORY_KEY, SPEAKER, seconds)
  }
  private update(output: string): void {
    if (this.route === undefined || this.speaker === undefined) return
    this.value = missedOutput({ route: this.route, speaker: this.speaker })
    if (output !== SPEAKER && changed(this.value, this.stored)) { this.stored = this.value; writeNumber(MEMORY_KEY, output, this.value) }
    if (this.logged !== null && Math.abs(this.value - this.logged) <= LOGGED_CHANGE) return
    this.logged = this.value
    console.info(`[recording] 네이티브 출력 지연 지금 경로 ${shown(this.route)}, 폰 스피커 ${shown(this.speaker)}, 차이 ${this.value.toFixed(3)}초`)
  }
}
