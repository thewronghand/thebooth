import type { GpuFailure } from './api'

export interface GpuFailureEvent { baseUrl: string; jobId: string; failure: GpuFailure }
type GpuFailureListener = (event: GpuFailureEvent) => void

const announced = new Set<string>()
const listeners = new Set<GpuFailureListener>()

export function announceGpuFailure(event: GpuFailureEvent): void {
  if (announced.has(event.jobId)) return
  announced.add(event.jobId)
  for (const listener of [...listeners]) listener(event)
}

export function subscribeGpuFailures(listener: GpuFailureListener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
