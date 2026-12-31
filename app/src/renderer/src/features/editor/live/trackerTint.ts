import type { BackdropPaint, SlotBackdrop, SlotName, TrackerColors, VisualizerScene } from '@/lib/api'
import { SWATCHES } from '../trackerColors'
import type { Tint } from './art/artPainter'
import type { Tone } from './palette'

const VEIL: Readonly<Record<Tone, number>> = { dark: 0.28, light: 0.25 }

export interface TrackerScreen { backed: readonly SlotName[]; colors: TrackerColors; time: (slot: SlotName) => number }
export type SlotTints = Partial<Record<SlotName, (tone: Tone) => Tint>>

const mix = (from: number, to: number, amount: number): number => from + (to - from) * amount

function mixColor(from: string, to: string, amount: number): string {
  const channel = (at: number): string => Math.round(mix(parseInt(from.slice(at, at + 2), 16), parseInt(to.slice(at, at + 2), 16), amount)).toString(16).padStart(2, '0')
  return `#${channel(1)}${channel(3)}${channel(5)}`
}

export function backdropAt({ veil, ink, strike }: BackdropPaint, rate: number, seconds: number): Tint {
  const count = veil.length
  const place = Math.min(Math.max(0, seconds) * rate, count)
  const [index, next, amount] = [Math.floor(place) % count, (Math.floor(place) + 1) % count, place % 1]
  return {
    veil: mix(veil[index], veil[next], amount),
    ...(ink && { ink: mixColor(ink[index], ink[next], amount) }),
    ...(strike && { strike: mixColor(strike[index], strike[next], amount) })
  }
}

function tintAt(tone: Tone, slot: SlotName, { backed, colors, time }: TrackerScreen, backdrop: SlotBackdrop | undefined): Tint {
  const color = colors[slot]
  const measured = backed.includes(slot) ? backdrop ? backdropAt(backdrop[tone], backdrop.rate, time(slot)) : { veil: VEIL[tone] } : {}
  if (color === 'auto') return measured
  return { veil: measured.veil, ...(color && { ink: SWATCHES[color][tone] }) }
}

export function trackerTints({ backdrops }: Pick<VisualizerScene, 'backdrops'>, screen: TrackerScreen): SlotTints {
  const slots = new Set([...screen.backed, ...Object.keys(screen.colors) as SlotName[]])
  return Object.fromEntries([...slots].map((slot) => [slot, (tone: Tone) => tintAt(tone, slot, screen, backdrops?.[slot])]))
}
