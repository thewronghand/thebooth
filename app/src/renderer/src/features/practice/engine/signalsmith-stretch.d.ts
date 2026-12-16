declare module 'signalsmith-stretch' {
  export interface StretchSchedule {
    output?: number
    active?: boolean
    input?: number
    rate?: number
    semitones?: number
  }
  export interface StretchNode extends AudioWorkletNode {
    addBuffers(channels: Float32Array[], transfer: Transferable[]): Promise<number>
    dropBuffers(): Promise<unknown>
    schedule(change: StretchSchedule): Promise<unknown>
    latency(): Promise<number>
  }
  interface CreateStretch {
    (context: BaseAudioContext, options?: AudioWorkletNodeOptions): Promise<StretchNode>
    moduleUrl?: string
  }
  const createStretch: CreateStretch
  export default createStretch
}
