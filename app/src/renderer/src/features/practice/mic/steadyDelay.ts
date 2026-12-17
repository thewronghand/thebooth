const DRIFT_SECONDS = 0.02

export class SteadyDelay {
  private held: number | null = null

  at(measured: number): number {
    if (this.held === null || Math.abs(measured - this.held) > DRIFT_SECONDS) this.held = measured
    return this.held
  }
}
