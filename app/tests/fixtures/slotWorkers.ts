import { SlotDrawing } from '@/features/editor/live/slotDrawing'
import type { SlotAnswer, SlotMessage, SlotWorkerHandle } from '@/features/editor/live/slotMessages'

export class FakeBitmap {
  closed = false
  constructor(readonly width: number, readonly height: number) {}
  close(): void { this.closed = true }
}

const blankContext = (): unknown => new Proxy({}, { get: () => () => ({ width: 1, fontBoundingBoxAscent: 1, fontBoundingBoxDescent: 0 }), set: () => true })

export class FakeCanvas {
  constructor(readonly width: number, readonly height: number) {}
  getContext(): unknown { return blankContext() }
  transferToImageBitmap(): FakeBitmap { return new FakeBitmap(this.width, this.height) }
}

export class InlineWorker implements SlotWorkerHandle {
  onmessage: SlotWorkerHandle['onmessage'] = null
  onerror: SlotWorkerHandle['onerror'] = null
  terminated = false
  readonly posted: SlotMessage[] = []
  private readonly drawing = new SlotDrawing({ fonts: { add: () => document.fonts }, answer: (answer) => { this.office.pass(() => { this.deliver(answer) }) } })

  constructor(private readonly office: SlotOffice) {}

  postMessage(message: SlotMessage): void {
    const sent = structuredClone(message)
    this.posted.push(sent)
    void this.drawing.receive(sent)
  }

  terminate(): void { this.terminated = true }

  private deliver(data: SlotAnswer): void { this.onmessage?.({ data } as MessageEvent<SlotAnswer>) }
}

export class SlotOffice {
  workers: InlineWorker[] = []
  private held: (() => void)[] | null = null
  private frames = new Map<number, FrameRequestCallback>()
  private count = 0

  readonly window = {
    devicePixelRatio: 1,
    matchMedia: () => ({ addEventListener: () => {}, removeEventListener: () => {} }),
    requestAnimationFrame: (callback: FrameRequestCallback): number => { this.frames.set(++this.count, callback); return this.count },
    cancelAnimationFrame: (id: number): void => { this.frames.delete(id) }
  }

  readonly spawn = (): InlineWorker => {
    const worker = new InlineWorker(this)
    this.workers.push(worker)
    return worker
  }

  get waitingFrames(): number { return this.frames.size }

  reset(): void { this.workers = []; this.held = null; this.frames.clear() }
  hold(): void { this.held = [] }
  release(): void { const held = this.held ?? []; this.held = null; for (const deliver of held) deliver() }
  pass(deliver: () => void): void { if (this.held) this.held.push(deliver); else deliver() }
  frame(): void { const due = [...this.frames.values()]; this.frames.clear(); for (const callback of due) callback(0) }
}

export const office = new SlotOffice()
export const spawnSlotWorker = office.spawn
