import type { Mode } from '@/features/theme/theme'
import type { Backdrop, SmoothArt } from './smoothStyle'

const COLORS: Record<Mode, { ground: string; ink: string }> = {
  light: { ground: '#f6f0f1', ink: '#b01e5c' },
  dark: { ground: '#1b181a', ink: '#e0709b' }
}

const DESK_STREAKS = 'M0 22 H62 M78 22 H96 M0 34 H24 M300 46 H360 M326 58 H360 M290 120 H306 M318 120 H360 M0 198 H84 M100 198 H122 M0 210 H40 M296 196 H360 M330 208 H360'
const PHONE_STREAKS = 'M0 30 H70 M84 30 H98 M0 42 H30 M276 60 H360 M310 72 H360 M0 150 H46 M58 150 H112 M300 176 H360 M272 176 H288 M0 214 H90 M320 214 H360'

export const AKIRA_ART: SmoothArt = (mode, id) => {
  const { ground, ink } = COLORS[mode]
  const hatch = `url(#${id}hatch)`
  const edge = { fill: ink, stroke: ink, strokeWidth: 9 }
  const dashed = { fill: ground, stroke: ink, strokeWidth: 3, strokeDasharray: '7 6' }
  return {
    paper: ground,
    ghost: {},
    faded: { mask: `url(#${id}lines)` },
    defs: <defs>
      <pattern id={`${id}hatch`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill={ground} /><rect width="3" height="7" fill={ink} /></pattern>
      <pattern id={`${id}slats`} width="8" height="6" patternUnits="userSpaceOnUse"><rect width="8" height="2" fill="#ffffff" /></pattern>
      <mask id={`${id}lines`} maskUnits="userSpaceOnUse" x="0" y="0" width="360" height="240"><rect width="360" height="240" fill={`url(#${id}slats)`} /></mask>
    </defs>,
    backdrop: ({ phone }: Backdrop) => <path d={phone ? PHONE_STREAKS : DESK_STREAKS} stroke={ink} strokeWidth="4" fill="none" />,
    plates: [{
      ghost: { tipEdge: dashed, budEdge: dashed, bud: { fill: ground } },
      paint: {
        standEdge: { fill: ground, stroke: ground, strokeWidth: 10 }, stand: { fill: ink },
        micEdge: { fill: ground, stroke: ground, strokeWidth: 12 }, mic: { fill: ink }, grille: { fill: hatch, stroke: ink, strokeWidth: 5 }, lamp: { fill: ink, stroke: ground, strokeWidth: 3 }, lampLive: { fill: ground },
        shellEdge: { fill: ground, stroke: ground, strokeWidth: 12 }, shell: { fill: ink }, screen: { fill: hatch }, bar: { fill: ground, stroke: ink, strokeWidth: 3 }, hole: { fill: ground }, target: { fill: ink, stroke: ground },
        tipEdge: { ...edge, strokeWidth: 8 }, tip: { fill: hatch }, budEdge: edge, bud: { fill: ground }, slit: { fill: ink },
        arrow: { stroke: ink, strokeWidth: 5 }, wave: { stroke: ink, strokeWidth: 2, strokeDasharray: '1 5' }, waveLoud: { stroke: ink, strokeWidth: 6 },
        badgeRim: { fill: ground }, badge: { fill: ink }, check: { stroke: ground, strokeWidth: 9 }
      }
    }]
  }
}
