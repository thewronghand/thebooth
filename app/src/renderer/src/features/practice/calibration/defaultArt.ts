import type { Mode } from '@/features/theme/theme'
import type { SmoothArt } from './smoothStyle'

const COLORS: Record<Mode, { paper: string; pale: string; soft: string; accent: string; dot: string; body: string; dark: string; live: string }> = {
  light: { paper: 'rgb(197 219 250 / 80%)', pale: '#c5dbfa', soft: '#99bbeb', accent: '#6794d2', dot: '#4574b5', body: '#285695', dark: '#112c52', live: 'oklch(72.3% 0.219 149.579)' },
  dark: { paper: 'rgb(42 69 112 / 80%)', pale: '#2a4570', soft: '#375b92', accent: '#3f6db3', dot: '#6794d2', body: '#8ab1e8', dark: '#e1ecfd', live: '#4fc48d' }
}

export const DEFAULT_ART: SmoothArt = (mode) => {
  const { paper, pale, soft, accent, dot, body, dark, live } = COLORS[mode]
  return {
    paper,
    ghost: { opacity: 0.35 },
    faded: { opacity: 0.3 },
    plates: [{
      paint: {
        stand: { fill: dark }, mic: { fill: body }, grille: { fill: soft }, mesh: { stroke: body }, lamp: { fill: pale }, lampLive: { fill: live },
        shell: { fill: dark }, screen: { fill: body }, bar: { fill: pale }, port: { fill: accent }, hole: { fill: pale }, target: { stroke: dot },
        tip: { fill: accent }, bud: { fill: '#ffffff' }, slit: { fill: soft },
        arrow: { stroke: dot }, wave: { stroke: body }, badgeRim: { fill: '#ffffff' }, badge: { fill: body }, check: { stroke: '#ffffff' }
      }
    }]
  }
}
