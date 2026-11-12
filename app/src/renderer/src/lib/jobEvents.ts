import type { JobSnapshot, JobStatus } from './api'

export interface JobEventsState {
  snapshot: JobSnapshot | null
  lastSequence: number
  error: string | null
}

export type JobEventAction =
  | { type: 'snapshot'; snapshot: JobSnapshot; sequence?: number }
  | { type: 'event'; sequence: number; snapshot: JobSnapshot }
  | { type: 'error'; message: string }

export const initialJobEventsState: JobEventsState = { snapshot: null, lastSequence: 0, error: null }

export function isTerminal(status: JobStatus): boolean {
  return status === 'done' || status === 'failed' || status === 'cancelled'
}

export function jobEventsReducer(state: JobEventsState, action: JobEventAction): JobEventsState {
  if (action.type === 'error') return { ...state, error: action.message }
  if (state.snapshot && isTerminal(state.snapshot.status) && !isTerminal(action.snapshot.status)) return state
  if (action.type === 'snapshot') {
    if (action.sequence !== undefined && (!Number.isSafeInteger(action.sequence) || action.sequence < state.lastSequence)) return state
    return { snapshot: action.snapshot, lastSequence: action.sequence ?? state.lastSequence, error: null }
  }
  if (!Number.isSafeInteger(action.sequence) || action.sequence <= state.lastSequence) return state
  return { snapshot: action.snapshot, lastSequence: action.sequence, error: null }
}
