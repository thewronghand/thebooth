type FailureSink = (label: string, error: unknown) => void

let sink: FailureSink | null = null

export function sendFailuresTo(next: FailureSink | null): void {
  sink = next
}

export function reportFailure(label: string, error: unknown): void {
  console.error(label, error)
  sink?.(label, error)
}
