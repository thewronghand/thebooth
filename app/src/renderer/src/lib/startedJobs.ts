export interface EngineConnection { baseUrl: string; token: string }
type StartedListener = (connection: EngineConnection, jobId: string) => void

const homes = new Map<string, EngineConnection>()
const started = new Set<string>()
const listeners = new Set<StartedListener>()

export function noteSeenJob(connection: EngineConnection, jobId: string): void {
  if (!homes.has(jobId)) homes.set(jobId, connection)
}

export function noteStartedJob(connection: EngineConnection, jobId: string): void {
  homes.set(jobId, connection)
  started.add(jobId)
  for (const listener of [...listeners]) listener(connection, jobId)
}

export function jobHome(jobId: string): EngineConnection | null {
  return homes.get(jobId) ?? null
}

export function wasStartedHere(jobId: string): boolean {
  return started.has(jobId)
}

export function subscribeStartedJobs(listener: StartedListener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
