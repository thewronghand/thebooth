import { stage, type OutputDelay } from '@/phone/native'

export function missedOutput({ route, speaker }: OutputDelay): number {
  return route === undefined || speaker === undefined ? 0 : Math.max(0, route - speaker)
}

const shown = (seconds: number | undefined) => seconds === undefined ? '모름' : `${seconds.toFixed(3)}초`

export class MissedOutput {
  private value = 0
  private asked = 0
  private measuredFor: string | null = null

  get seconds(): number { return this.value }

  follow(output: string): void {
    if (output === this.measuredFor) return
    this.measuredFor = output
    this.value = 0
    this.asked += 1
    const ask = this.asked
    stage.outputDelay().then((delay) => {
      if (ask !== this.asked) return
      this.value = missedOutput(delay)
      console.info(`[recording] 네이티브 출력 지연 지금 경로 ${shown(delay.route)}, 폰 스피커 ${shown(delay.speaker)}, 보정 ${this.value.toFixed(3)}초`)
    }, () => { if (ask === this.asked) this.measuredFor = null })
  }
  stop(): void {
    this.asked += 1
    this.measuredFor = null
  }
}
