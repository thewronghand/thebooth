import { nextFrame } from '@/lib/scheduler'
import type { PickedSlot } from '../slotNames'
import type { VisualizerFont } from './fonts'
import type { SlotAnswer, SlotLook, SlotPaint, SlotPicture, SlotScene, SlotWorkerHandle } from './slotMessages'

const WORKER_FAILED = '비주얼라이저 그리기 작업이 멈췄습니다.'

type Spawn = () => SlotWorkerHandle
type PictureTarget = Pick<CanvasRenderingContext2D, 'drawImage'>
export interface ShownSlots { scenes: readonly SlotScene[]; look: SlotLook; fonts: readonly VisualizerFont[] | null }
type DrawnSlot = Pick<SlotScene, 'slot' | 'key'>
export interface PoolFrame { slots: readonly DrawnSlot[]; moment: number; scale: number; seconds: (slot: PickedSlot) => number }

class Cell {
  failure: Error | null = null
  private worker: SlotWorkerHandle | null = null
  private scene: SlotScene | null = null
  private look: SlotLook | null = null
  private fonts: readonly VisualizerFont[] | null = null
  private version = 0
  private oldest = 0
  private busy = false
  private sent = ''
  private next: SlotPaint | null = null
  private picture: SlotPicture | null | undefined

  constructor(private readonly spawn: Spawn, private readonly changed: () => void) {}

  shows(key: string): boolean { return this.scene?.key === key }

  get ready(): string | undefined {
    return this.picture !== undefined || this.failure ? this.scene?.key : undefined
  }

  show(scene: SlotScene, look: SlotLook, fonts: ShownSlots['fonts']): void {
    const replaced = scene !== this.scene
    if (!this.worker && !replaced) return
    const moved = scene.key !== this.scene?.key
    if (moved) this.forget()
    const worker = this.worker ?? this.start()
    if (fonts && fonts !== this.fonts) worker.postMessage({ type: 'fonts', version: ++this.version, fonts })
    if (replaced) worker.postMessage({ type: 'scene', version: ++this.version, scene })
    if (moved) this.oldest = this.version
    if (look !== this.look) worker.postMessage({ type: 'look', version: ++this.version, look })
    this.scene = scene
    this.look = look
    this.fonts = fonts ?? this.fonts
  }

  clear(): void {
    this.forget()
    this.rest()
    this.scene = null
    this.oldest = ++this.version
  }

  request(paint: SlotPaint): void {
    this.next = this.signature(paint) === this.sent ? null : paint
    this.send()
  }

  rest(): void { this.next = null }

  compose(target: PictureTarget, scale: number): void {
    if (!this.picture) return
    const { image, x, y, scale: drawn } = this.picture
    if (drawn === scale) { target.drawImage(image, x, y); return }
    const ratio = scale / drawn
    target.drawImage(image, x * ratio, y * ratio, image.width * ratio, image.height * ratio)
  }

  stop(): void {
    this.forget()
    this.release()
  }

  private start(): SlotWorkerHandle {
    const worker = this.spawn()
    worker.onmessage = ({ data }) => { this.receive(data) }
    worker.onerror = () => { this.release(); this.failure = new Error(WORKER_FAILED); this.changed() }
    this.worker = worker
    this.look = null
    this.fonts = null
    return worker
  }

  private release(): void {
    if (this.worker) {
      this.worker.onmessage = null
      this.worker.onerror = null
      this.worker.terminate()
    }
    this.worker = null
    this.busy = false
    this.sent = ''
    this.next = null
  }

  private forget(): void {
    this.picture?.image.close()
    this.picture = undefined
    this.failure = null
  }

  private signature({ moment, scale, seconds }: SlotPaint): string { return [this.version, moment, scale, seconds].join() }

  private send(): void {
    if (this.busy || !this.next || !this.worker) return
    const paint = this.next
    this.next = null
    this.busy = true
    this.sent = this.signature(paint)
    this.worker.postMessage({ type: 'paint', paint })
  }

  private receive(answer: SlotAnswer): void {
    this.busy = false
    if (answer.type === 'failed') {
      if (answer.version === this.version) this.failure = new Error(answer.reason)
    } else if (answer.version < this.oldest) answer.picture?.image.close()
    else {
      this.forget()
      this.picture = answer.picture
    }
    this.send()
    this.changed()
  }
}

export class SlotPool {
  private readonly cells = new Map<PickedSlot, Cell>()
  private readonly listeners = new Set<() => void>()
  private redraw: () => void = () => {}
  private cancel: (() => void) | null = null
  private ready = '{}'

  constructor(private readonly spawn: Spawn) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  readonly readyKeys = (): string => this.ready

  open(redraw: () => void): void { this.redraw = redraw }

  close(): void {
    this.cancelFrame()
    this.redraw = () => {}
    for (const cell of this.cells.values()) cell.stop()
    this.cells.clear()
    this.refresh()
  }

  show(shown: ShownSlots | null): void {
    if (!shown) for (const cell of this.cells.values()) cell.clear()
    else {
      const { scenes, look, fonts } = shown
      for (const [slot, cell] of this.cells) {
        if (scenes.some((scene) => scene.slot === slot)) continue
        cell.stop()
        this.cells.delete(slot)
      }
      for (const scene of scenes) this.cell(scene.slot).show(scene, look, fonts)
    }
    this.refresh()
  }

  draw(target: PictureTarget, { slots, moment, scale, seconds }: PoolFrame): void {
    this.cancelFrame()
    const drawn: Cell[] = []
    for (const [slot, cell] of this.cells) {
      if (!slots.some((wanted) => wanted.slot === slot && cell.shows(wanted.key))) cell.rest()
    }
    for (const { slot, key } of slots) {
      const cell = this.cells.get(slot)
      if (!cell?.shows(key)) continue
      cell.request({ moment, scale, seconds: seconds(slot) })
      drawn.push(cell)
    }
    for (const cell of drawn) cell.compose(target, scale)
    const failure = drawn.find((cell) => cell.failure)?.failure
    if (failure) throw failure
  }

  private cell(slot: PickedSlot): Cell {
    const known = this.cells.get(slot)
    if (known) return known
    const cell = new Cell(this.spawn, () => { this.arrived() })
    this.cells.set(slot, cell)
    return cell
  }

  private arrived(): void {
    this.refresh()
    this.cancel ??= nextFrame(() => { this.cancel = null; this.redraw() })
  }

  private cancelFrame(): void {
    this.cancel?.()
    this.cancel = null
  }

  private refresh(): void {
    const ready = JSON.stringify(Object.fromEntries([...this.cells].map(([slot, cell]) => [slot, cell.ready])))
    if (ready === this.ready) return
    this.ready = ready
    for (const listener of this.listeners) listener()
  }
}
