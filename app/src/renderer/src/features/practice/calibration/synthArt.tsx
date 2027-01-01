import type { Mode } from '@/features/theme/theme'
import type { Backdrop, SmoothArt } from './smoothStyle'

interface Colors { sky: readonly [string, string, string]; floor: string; line: string; night: string; body: string; rim: string; bud: string; budEnd: string; wave: string; arrow: string }

const COLORS: Record<Mode, Colors> = {
  light: { sky: ['#cdb7ec', '#f6b3c8', '#ffe0b8'], floor: '#e9c6e4', line: '#a95bb0', night: '#2b1552', body: '#5b3a9c', rim: '#2b1552', bud: '#ffffff', budEnd: '#e3d3f5', wave: '#0b6a84', arrow: '#5d2a8a' },
  dark: { sky: ['#120f2e', '#3a1c6e', '#a13a86'], floor: '#1a1040', line: '#b0429a', night: '#120f2e', body: '#3d2a86', rim: '#120f2e', bud: '#ffffff', budEnd: '#cbb8f2', wave: '#4fe3f2', arrow: '#ffd75e' }
}
const SUNSET = ['#ffd75e', '#ff7a59', '#e0366f'] as const
const HORIZON = 176
const SLATS = [[100, 3], [114, 4], [129, 5], [145, 6], [162, 8]] as const
const GRID = `${[186, 199, 216, 237].map((y) => `M0 ${y} H360`).join(' ')} ${[-420, -260, -150, -60, 20, 100, 180, 260, 340, 420, 510, 620, 780].map((x) => `M${180 + (x - 180) * 0.28} ${HORIZON} L${x} 240`).join(' ')}`

export const SYNTH_ART: SmoothArt = (mode, id) => {
  const { sky, floor, line, night, body, rim, bud, budEnd, wave, arrow } = COLORS[mode]
  const shade = (name: string, colors: readonly string[]) => <linearGradient id={`${id}${name}`} x1="0" y1="0" x2="0" y2="1">{colors.map((color, index) => <stop key={color} offset={index / (colors.length - 1)} stopColor={color} />)}</linearGradient>
  const sunset = `url(#${id}sunset)`
  const edge = { fill: rim, stroke: rim, strokeWidth: 6 }
  const sun = ({ phone, done }: Backdrop) => done ? null : <circle cx={phone ? 180 : 236} cy="98" r="84" fill={sunset} mask={`url(#${id}slats)`} />
  return {
    paper: sky[0],
    ghost: { opacity: 0.45 },
    faded: { opacity: 0.35 },
    defs: <defs>
      {shade('sky', sky)}{shade('sunset', SUNSET)}{shade('bud', [bud, budEnd])}
      <mask id={`${id}slats`} maskUnits="userSpaceOnUse" x="0" y="0" width="360" height="240"><rect width="360" height="240" fill="#ffffff" />{SLATS.map(([y, height]) => <rect key={y} y={y} width="360" height={height} fill="#000000" />)}</mask>
      <clipPath id={`${id}sky-area`}><rect width="360" height={HORIZON} /></clipPath>
    </defs>,
    backdrop: (place) => <>
      <g clipPath={`url(#${id}sky-area)`}><rect width="360" height={HORIZON} fill={`url(#${id}sky)`} />{sun(place)}</g>
      <rect y={HORIZON} width="360" height={240 - HORIZON} fill={floor} />
      <path d={GRID} stroke={line} strokeWidth="1.5" fill="none" />
    </>,
    plates: [{
      paint: {
        standEdge: edge, stand: { fill: body },
        micEdge: edge, mic: { fill: body }, grille: { fill: night }, mesh: { stroke: sunset }, lamp: { fill: night }, lampLive: { fill: SUNSET[0] },
        shellEdge: edge, shell: { fill: night }, screen: { fill: body }, bar: { fill: SUNSET[0] }, port: { fill: body }, hole: { fill: SUNSET[0] }, target: { stroke: SUNSET[0] },
        tipEdge: edge, tip: { fill: SUNSET[1] }, budEdge: edge, bud: { fill: `url(#${id}bud)` }, slit: { fill: SUNSET[2] },
        arrow: { stroke: arrow, strokeWidth: 4.5 }, wave: { stroke: wave, strokeWidth: 5 },
        badgeRim: { fill: night }, badge: { fill: sunset }, check: { stroke: night, strokeWidth: 8 }
      }
    }]
  }
}
