import type { JobSnapshot } from '@/lib/api'

export function snapshot(changes: Partial<JobSnapshot> = {}): JobSnapshot {
  return {
    id: 'job-1', kind: 'make', created_at: '2026-01-01T00:00:00Z', status: 'queued',
    stage: null, progress: null, message: null, result: null, error: null,
    cancel_requested: false, partial: null, ...changes
  }
}
