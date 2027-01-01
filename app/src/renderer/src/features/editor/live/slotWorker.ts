import { SlotDrawing } from './slotDrawing'
import type { SlotAnswer, SlotMessage } from './slotMessages'

interface WorkerScope {
  fonts: FontFaceSet
  onmessage: ((event: MessageEvent<SlotMessage>) => void) | null
  postMessage(answer: SlotAnswer, transfer: Transferable[]): void
}

const scope = self as unknown as WorkerScope
const drawing = new SlotDrawing({ fonts: scope.fonts, answer: (answer, transfer) => { scope.postMessage(answer, transfer) } })

scope.onmessage = (event) => { void drawing.receive(event.data) }
