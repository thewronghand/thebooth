import type { RuntimeCpuReason, RuntimeDevice, RuntimeReconfigureRefusal } from '@shared/ipc'
import type { GpuCard, GpuDriver } from './gpuSupport'

export type WindowsChoice = 'gpu' | 'cpu'
export type WindowsVariant = 'cpu' | 'cu126' | 'cu132'

export interface GpuProbe {
  card: () => Promise<GpuCard>
  driver: () => Promise<GpuDriver>
}

export interface WindowsSituation {
  chosen?: WindowsChoice
  previous?: WindowsVariant
  device: RuntimeDevice
  gpuInstallUsable: boolean
}

export interface WindowsPlan {
  variant: WindowsVariant
  cpuReason?: RuntimeCpuReason
  movedToCpu?: string
  reinstallForGpu?: true
  forgetChoice?: true
  whenReady?: { device: RuntimeDevice; choice?: 'cpu' }
}

export function recordedWindowsVariant(value: unknown): WindowsVariant | undefined {
  if (typeof value !== 'object' || value === null || !('variant' in value)) return undefined
  return value.variant === 'cpu' || value.variant === 'cu126' || value.variant === 'cu132' ? value.variant : undefined
}

export function recordedWindowsChoice(value: unknown): WindowsChoice | undefined {
  if (typeof value !== 'object' || value === null || !('variant' in value)) return undefined
  if (value.variant === 'cpu') return 'cpu'
  return value.variant === 'gpu' || value.variant === 'cu132' ? 'gpu' : undefined
}

function gpuVariant(variant: WindowsVariant | undefined): 'cu126' | 'cu132' | undefined {
  return variant === 'cpu' ? undefined : variant
}

export function gpuInstallMatches(state: unknown, lockHash: string): boolean {
  return gpuVariant(recordedWindowsVariant(state)) !== undefined && (state as Record<string, unknown>).lockHash === lockHash
}

function cpuBecause(cpuReason: RuntimeCpuReason, { chosen }: WindowsSituation): WindowsPlan {
  return { variant: 'cpu', cpuReason, whenReady: { device: 'auto' }, ...(chosen && { forgetChoice: true }) }
}

function unsupportedPlan(card: string, situation: WindowsSituation): WindowsPlan {
  const installed = situation.gpuInstallUsable ? gpuVariant(situation.previous) : undefined
  if (!installed) return cpuBecause({ cause: 'unsupported', card }, situation)
  return {
    variant: installed,
    ...(situation.chosen && { forgetChoice: true }),
    ...(situation.device === 'auto' && { movedToCpu: card, whenReady: { device: 'cpu' } })
  }
}

async function legacyPlan(card: string, situation: WindowsSituation, probe: GpuProbe): Promise<WindowsPlan> {
  const { chosen, device, previous, gpuInstallUsable } = situation
  if (device === 'cpu') {
    if (previous === 'cu126') return { variant: 'cu126' }
    if (previous === 'cu132' && gpuInstallUsable) return { variant: 'cu132', reinstallForGpu: true }
    return { variant: 'cpu', whenReady: { device: 'auto', choice: 'cpu' } }
  }
  const driver = await probe.driver()
  if (typeof driver === 'string') return { variant: previous === 'cu126' || chosen === 'gpu' ? 'cu126' : 'cpu' }
  return driver.cu126 ? { variant: 'cu126' } : cpuBecause({ cause: 'old-driver', card }, situation)
}

async function currentVariant(modern: boolean, { chosen, device, previous }: WindowsSituation, probe: GpuProbe): Promise<WindowsVariant> {
  const installed = gpuVariant(previous)
  if (device === 'cpu' && installed) return installed
  const keepLegacy = !modern && previous === 'cu126'
  if (chosen === 'gpu') return keepLegacy ? 'cu126' : 'cu132'
  const driver = await probe.driver()
  if (driver === 'missing') return 'cpu'
  if (keepLegacy) return 'cu126'
  if (driver === 'unknown') return previous ?? 'cpu'
  return driver.cu132 ? 'cu132' : 'cpu'
}

export async function planWindowsVariant(situation: WindowsSituation, probe: GpuProbe): Promise<WindowsPlan> {
  if (situation.chosen === 'cpu') return { variant: 'cpu' }
  const card = await probe.card()
  if (card.kind === 'unsupported') return unsupportedPlan(card.name, situation)
  if (card.kind === 'legacy') return legacyPlan(card.name, situation, probe)
  const variant = await currentVariant(card.kind === 'modern', situation, probe)
  return { variant, ...(card.kind === 'modern' && variant === 'cu126' && { reinstallForGpu: true }) }
}

export async function gpuRefusal(probe: GpuProbe): Promise<Extract<RuntimeReconfigureRefusal, 'unsupported-gpu' | 'old-driver'> | null> {
  const card = await probe.card()
  if (card.kind === 'unsupported') return 'unsupported-gpu'
  if (card.kind !== 'legacy') return null
  const driver = await probe.driver()
  return typeof driver === 'string' || driver.cu126 ? null : 'old-driver'
}
