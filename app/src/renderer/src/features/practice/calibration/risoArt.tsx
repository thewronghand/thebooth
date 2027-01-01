import type { Mode } from '@/features/theme/theme'
import type { SmoothArt } from './smoothStyle'

const COLORS: Record<Mode, { paper: string; blue: string; pink: string; bare: string; blend: 'multiply' | 'screen' }> = {
  light: { paper: '#eceef3', blue: '#3f72b2', pink: '#ee78ac', bare: '#ffffff', blend: 'multiply' },
  dark: { paper: '#1c1b30', blue: '#7fa9d6', pink: '#b85f86', bare: '#000000', blend: 'screen' }
}

export const RISO_ART: SmoothArt = (mode, id) => {
  const { paper, blue, pink, bare, blend } = COLORS[mode]
  const dots = (ink: string, name: string, radius: number, turn: number) => <pattern id={`${id}${name}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform={`rotate(${turn})`}><rect width="6" height="6" fill={bare} /><circle cx="3" cy="3" r={radius} fill={ink} /></pattern>
  const [blueDots, pinkDots, palePink] = ['blue', 'pink', 'pale'].map((name) => `url(#${id}${name})`)
  return {
    paper,
    ghost: { mask: `url(#${id}thin)` },
    faded: { mask: `url(#${id}thin)` },
    defs: <defs>
      {dots(blue, 'blue', 2, 45)}
      {dots(pink, 'pink', 2.3, 20)}
      {dots(pink, 'pale', 1.5, 20)}
      <pattern id={`${id}grain`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><circle cx="2.5" cy="2.5" r="1.5" fill="#ffffff" /></pattern>
      <mask id={`${id}thin`} maskUnits="userSpaceOnUse" x="-120" y="-160" width="600" height="560"><rect x="-120" y="-160" width="600" height="560" fill={`url(#${id}grain)`} /></mask>
    </defs>,
    plates: [
      {
        group: { transform: 'translate(4 3)', style: { mixBlendMode: blend } },
        backdrop: ({ phone, done }) => <circle cx={phone || done ? 180 : 236} cy="112" r="92" fill={palePink} />,
        paint: {
          stand: { fill: pink }, mic: { fill: bare }, grille: { fill: pink }, lamp: { fill: bare }, lampLive: { fill: pink },
          shell: { fill: pink }, screen: { fill: pinkDots }, bar: { fill: bare }, target: { fill: bare, stroke: bare, strokeWidth: 7 },
          tip: { fill: pink }, bud: { fill: bare }, slit: { fill: pink },
          wave: { stroke: palePink }, waveLoud: { stroke: pink, strokeWidth: 5 }, badgeRim: { fill: bare }, badge: { fill: pink }, check: { stroke: bare }
        }
      },
      {
        group: { style: { mixBlendMode: blend } },
        paint: {
          stand: { fill: blue }, mic: { fill: blue }, grille: { fill: blueDots }, mesh: { stroke: blue }, lamp: { fill: blueDots }, lampLive: { fill: bare },
          shell: { fill: blue }, screen: { fill: blueDots }, bar: { fill: bare }, hole: { fill: blue }, target: { fill: bare, stroke: blue, strokeWidth: 4 },
          tip: { fill: blueDots }, budEdge: { fill: blue, stroke: blue, strokeWidth: 5 }, bud: { fill: bare }, slit: { fill: blue },
          arrow: { stroke: blue, strokeWidth: 4 }, wave: { stroke: blueDots }, waveLoud: { stroke: blue, strokeWidth: 5 }, badgeRim: { fill: bare }, badge: { fill: blue }, check: { stroke: bare }
        }
      }
    ]
  }
}
