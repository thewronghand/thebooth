import type { Mode } from '@/features/theme/theme'
import type { SmoothArt } from './smoothStyle'

interface Colors { paper: string; drop: string; top: string; bottom: string; rim: string; deep: string; bud: string; budEnd: string; budRim: string; live: string; mark: string; gloss: string }

const COLORS: Record<Mode, Colors> = {
  light: { paper: '#fdecef', drop: '#f9d3db', top: '#f9c3ce', bottom: '#e58097', rim: '#d96f88', deep: '#c65a75', bud: '#ffffff', budEnd: '#fde3e8', budRim: '#eda0b0', live: '#7fb069', mark: '#8f3a50', gloss: '#ffffff' },
  dark: { paper: '#3a242b', drop: '#4d2f38', top: '#f0b3c0', bottom: '#c96a82', rim: '#b9576f', deep: '#a34a62', bud: '#fff3f5', budEnd: '#f3c3cd', budRim: '#d98fa0', live: '#a5d68f', mark: '#f6ccd5', gloss: '#ffffff' }
}

export const JELLY_ART: SmoothArt = (mode, id) => {
  const { paper, drop, top, bottom, rim, deep, bud, budEnd, budRim, live, mark, gloss } = COLORS[mode]
  const shade = (name: string, from: string, to: string) => <linearGradient id={`${id}${name}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={from} /><stop offset="1" stopColor={to} /></linearGradient>
  const plump = (color: string, strokeWidth: number) => ({ fill: color, stroke: color, strokeWidth })
  const shine = { fill: gloss, opacity: 0.8 }
  return {
    paper,
    ghost: { opacity: 0.4 },
    faded: { opacity: 0.3 },
    defs: <defs>{shade('body', top, bottom)}{shade('bud', bud, budEnd)}</defs>,
    backdrop: ({ phone }) => <g fill={drop}>
      <circle cx="44" cy="186" r="22" /><circle cx="82" cy="212" r="10" /><circle cx={phone ? 300 : 318} cy="56" r="18" /><circle cx={phone ? 330 : 296} cy="28" r="8" /><circle cx="326" cy="168" r="11" />
    </g>,
    plates: [{
      paint: {
        standEdge: plump(deep, 9), stand: { fill: deep },
        micEdge: plump(rim, 9), mic: { fill: `url(#${id}body)`, opacity: 0.92 }, grille: { fill: gloss, opacity: 0.38 }, mesh: { stroke: deep, strokeWidth: 7 }, micGloss: shine, lamp: { fill: gloss, opacity: 0.6 }, lampLive: { fill: live, stroke: gloss, strokeWidth: 3 },
        shellEdge: plump(rim, 8), shell: { fill: deep }, screen: { fill: `url(#${id}body)`, opacity: 0.92 }, screenGloss: { stroke: gloss, opacity: 0.7, fill: 'none' }, bar: { fill: gloss, opacity: 0.8 }, hole: { fill: gloss }, target: { stroke: gloss, strokeWidth: 3.5 },
        tipEdge: plump(rim, 6), tip: { fill: top, opacity: 0.9 }, budEdge: plump(budRim, 8), bud: { fill: `url(#${id}bud)` }, slit: { fill: budRim }, budGloss: { fill: gloss, opacity: 0.9 },
        arrow: { stroke: mark, strokeWidth: 5 }, wave: { stroke: mark, strokeWidth: 6 },
        badgeRim: { fill: gloss }, badge: { fill: `url(#${id}body)`, stroke: rim, strokeWidth: 4 }, badgeGloss: shine, check: { stroke: gloss, strokeWidth: 10 }
      }
    }]
  }
}
