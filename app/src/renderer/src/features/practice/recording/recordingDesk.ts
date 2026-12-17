import { bridge } from '@/lib/bridge'
import { SongRecorder, type Recording } from './songRecorder'

export const RECORDING_FAILED = '녹음을 저장하지 못해 멈췄습니다. 디스크 공간을 확인한 뒤 처음부터 다시 불러 주세요.'

export interface KeptRecording extends Recording { songId: string; exported: string | null }
interface Singing { songId: string; recorder: SongRecorder }

const sink = {
  start: () => bridge().startRecording(),
  append: (id: string, part: Uint8Array<ArrayBuffer>) => bridge().appendRecording(id, part),
  discard: (id: string) => bridge().discardRecording(id)
}
const logFailure = (reason: unknown) => console.error('[recording] 임시 녹음을 지우지 못했습니다.', reason)

export class RecordingDesk {
  private singing: Singing | null = null
  private kept: KeptRecording | null = null
  private readonly listeners = new Set<() => void>()

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  recorderFor(songId: string, onFailure: () => void): SongRecorder {
    if (this.singing?.songId === songId) return this.singing.recorder
    this.drop()
    const recorder = new SongRecorder(sink, onFailure)
    this.singing = { songId, recorder }
    return recorder
  }
  recorded(songId: string): boolean { return this.singing?.songId === songId && !this.singing.recorder.empty }
  keptFor(songId: string): KeptRecording | null { return this.kept?.songId === songId ? this.kept : null }
  unsaved(songId: string): boolean { return this.recorded(songId) || this.keptFor(songId)?.exported === null }

  async keep(songId: string): Promise<void> {
    const { singing } = this
    if (singing?.songId !== songId) return
    this.singing = null
    try {
      const recording = await singing.recorder.finish()
      if (recording) this.kept = { ...recording, songId, exported: null }
    } catch (reason) {
      void singing.recorder.discard().catch(logFailure)
      throw reason
    } finally { this.changed() }
  }
  exported(id: string, path: string): void {
    if (this.kept?.id !== id) return
    this.kept = { ...this.kept, exported: path }
    this.changed()
  }
  discard(songId: string): void {
    if (this.singing?.songId === songId || this.kept?.songId === songId) this.drop()
  }
  changed(): void { for (const listener of [...this.listeners]) listener() }

  private drop(): void {
    const { singing, kept } = this
    this.singing = null
    this.kept = null
    if (singing) void singing.recorder.discard().catch(logFailure)
    if (kept) void sink.discard(kept.id).catch(logFailure)
    this.changed()
  }
}

export const recordingDesk = new RecordingDesk()
