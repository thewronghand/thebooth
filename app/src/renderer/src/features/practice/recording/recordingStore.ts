import { SongRecorder, type RecorderOptions, type Recording, type RecordingSink } from './songRecorder'
import { stopJob, type JobApi } from './stopJob'
import { reportFailure } from '@shared/reportFailure'

export const RECORDING_FAILED = '녹음을 저장하지 못해 멈췄습니다. 디스크 공간을 확인한 뒤 처음부터 다시 불러 주세요.'

export const RECORDING_CUT = '녹음을 저장하지 못해 여기서 멈췄습니다. 그 앞까지 부른 것은 「끝내기」로 들을 수 있습니다.'

export interface KeptRecording extends Recording { songId: string; exported: string | null; exporting: boolean; scoreError: string | null }
interface Singing { songId: string; recorder: SongRecorder }

export const isUnsaved = (kept: KeptRecording | null): boolean => kept !== null && (kept.exported === null || kept.exporting)
const logFailure = (reason: unknown) => reportFailure('[recording] 임시 녹음을 지우지 못했습니다.', reason)

export class RecordingDesk {
  private singing: Singing | null = null
  private kept: KeptRecording | null = null
  private readonly jobs = new Map<string, (() => Promise<void>)[]>()
  private readonly listeners = new Set<() => void>()

  readonly tailSeconds: number

  constructor(private readonly sink: RecordingSink, private readonly options: RecorderOptions = {}) {
    this.tailSeconds = options.tailSeconds ?? 0
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  recorderFor(songId: string, onFailure: () => void): SongRecorder {
    if (this.singing?.songId === songId) return this.singing.recorder
    this.drop()
    const recorder = new SongRecorder(this.sink, onFailure, this.options)
    this.singing = { songId, recorder }
    return recorder
  }
  recorded(songId: string): boolean { return this.singing?.songId === songId && !this.singing.recorder.empty }
  keptFor(songId: string): KeptRecording | null { return this.kept?.songId === songId ? this.kept : null }
  unsaved(songId: string): boolean { return this.recorded(songId) || isUnsaved(this.keptFor(songId)) }
  anyUnsaved(): string | null {
    const songId = this.singing?.songId ?? this.kept?.songId
    return songId !== undefined && this.unsaved(songId) ? songId : null
  }

  async keep(songId: string): Promise<void> {
    const { singing } = this
    if (singing?.songId !== songId) return
    this.singing = null
    try {
      const recording = await singing.recorder.finish()
      if (recording) this.kept = { ...recording, songId, exported: null, exporting: false, scoreError: null }
    } catch (reason) {
      void singing.recorder.discard().catch(logFailure)
      throw reason
    } finally { this.changed() }
  }
  startJob(id: string, api: JobApi, submit: () => Promise<{ job_id: string }>): Promise<string> {
    const started = submit().then(({ job_id }) => job_id)
    this.jobs.set(id, [...this.jobs.get(id) ?? [], () => stopJob(api, started)])
    return started
  }
  exportStarted(id: string): void { this.update(id, { exporting: true }) }
  exportEnded(id: string, path: string | null): void { this.update(id, { exporting: false, ...path !== null && { exported: path } }) }
  scoreStopped(id: string, message: string | null): void { this.update(id, { scoreError: message }) }
  discard(songId: string): void {
    if (this.singing?.songId === songId || this.kept?.songId === songId) this.drop()
  }
  changed(): void { for (const listener of [...this.listeners]) listener() }

  private update(id: string, patch: Partial<KeptRecording>): void {
    if (this.kept?.id !== id) return
    this.kept = { ...this.kept, ...patch }
    this.changed()
  }
  private async remove(id: string): Promise<void> {
    const stops = this.jobs.get(id) ?? []
    this.jobs.delete(id)
    await Promise.all(stops.map((stop) => stop()))
    await this.sink.discard(id)
  }
  private drop(): void {
    const { singing, kept } = this
    this.singing = null
    this.kept = null
    if (singing) void singing.recorder.discard().catch(logFailure)
    if (kept) void this.remove(kept.id).catch(logFailure)
    this.changed()
  }
}
