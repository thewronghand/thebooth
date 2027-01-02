import { useSyncExternalStore } from 'react'
import { ONBOARDING_MODELS, readPending, writePending, type OnboardingModel } from './onboardingMemory'

export interface OnboardingState {
  pending: readonly OnboardingModel[]
  errors: Readonly<Partial<Record<OnboardingModel, string>>>
  round: number
  screenOpen: boolean
  reserved: boolean
}

class OnboardingQueue {
  private state: OnboardingState = { pending: readPending(), errors: {}, round: 0, screenOpen: false, reserved: false }
  private readonly listeners = new Set<() => void>()

  readonly getState = (): OnboardingState => this.state
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  reserve(): () => void {
    const { pending } = this.state
    writePending(ONBOARDING_MODELS)
    this.change({ pending: ONBOARDING_MODELS, reserved: true })
    return () => {
      writePending(pending)
      this.change({ pending, reserved: false })
    }
  }
  begin(names: readonly OnboardingModel[]): void {
    const pending = ONBOARDING_MODELS.filter((name) => names.includes(name))
    writePending(pending)
    this.change({ pending, errors: {}, round: this.state.round + 1, screenOpen: pending.length > 0, reserved: false })
  }
  closeScreen(): void { this.change({ screenOpen: false }) }
  request(name: OnboardingModel): void {
    const pending = ONBOARDING_MODELS.filter((item) => item === name || this.has(item))
    writePending(pending)
    this.change({ pending, round: this.state.round + 1 })
  }
  resume(): void { this.change({ round: this.state.round + 1 }) }

  has(name: OnboardingModel): boolean { return this.state.pending.includes(name) }
  drop(name: OnboardingModel): void {
    if (!this.has(name)) return
    const pending = this.state.pending.filter((item) => item !== name)
    writePending(pending)
    this.change({ pending, errors: { ...this.state.errors, [name]: undefined } })
  }
  fail(name: OnboardingModel, message: string): void {
    if (this.has(name)) this.change({ errors: { ...this.state.errors, [name]: message } })
  }
  clearError(name: OnboardingModel): void {
    if (this.state.errors[name] !== undefined) this.change({ errors: { ...this.state.errors, [name]: undefined } })
  }

  private change(next: Partial<OnboardingState>): void {
    this.state = { ...this.state, ...next }
    for (const listener of [...this.listeners]) listener()
  }
}

export const onboardingQueue = new OnboardingQueue()

export function useOnboarding(): OnboardingState {
  return useSyncExternalStore(onboardingQueue.subscribe, onboardingQueue.getState, onboardingQueue.getState)
}
