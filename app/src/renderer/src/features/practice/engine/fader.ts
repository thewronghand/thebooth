interface Segment { from: number; to: number; start: number; end: number }

function levelIn({ from, to, start, end }: Segment, time: number): number {
  return time >= end ? to : from + (to - from) * (time - start) / (end - start)
}

export class Fader {
  readonly node: GainNode
  private segments: Segment[] = []

  constructor(private readonly context: BaseAudioContext, private readonly initial: number) {
    this.node = new GainNode(context, { gain: initial })
  }

  fadeTo(level: number, start: number, seconds: number): void {
    const from = this.levelAt(start)
    const { gain } = this.node
    gain.cancelAndHoldAtTime(start)
    // 외부 제약: cancelAndHoldAtTime은 start 뒤에 남은 이벤트가 없으면 값을 고정하지 않아, 시작값이 없으면 램프가 지난 이벤트부터 보간된다.
    gain.setValueAtTime(from, start)
    gain.linearRampToValueAtTime(level, start + seconds)
    this.segments = [...this.recent().filter((segment) => segment.start < start), { from, to: level, start, end: start + seconds }]
  }

  private levelAt(time: number): number {
    const segment = this.segments.filter((candidate) => candidate.start <= time).at(-1)
    return segment ? levelIn(segment, time) : this.initial
  }
  private recent(): Segment[] {
    const upcoming = this.segments.filter((segment) => segment.start > this.context.currentTime).length
    return this.segments.slice(-upcoming - 1)
  }
}
