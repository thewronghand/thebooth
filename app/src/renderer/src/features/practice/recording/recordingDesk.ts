import { bridge } from '@/lib/bridge'
import { RecordingDesk } from './recordingStore'

export const recordingDesk = new RecordingDesk({
  start: () => bridge().startRecording(),
  append: (id: string, part: Uint8Array<ArrayBuffer>) => bridge().appendRecording(id, part),
  discard: (id: string) => bridge().discardRecording(id)
})
