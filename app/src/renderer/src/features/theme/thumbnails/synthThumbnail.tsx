import type { Thumbnail } from './dots'

const COLORS = {
  light: { sky: ['#8f6fd6', '#f58fb4', '#ffd9a8'], floor: '#5b2f96', line: '#ff9fd0', palm: '#2b1552', hill: '#7a46b0' },
  dark: { sky: ['#120f2e', '#4a1f80', '#d1407f'], floor: '#140c33', line: '#e04fb0', palm: '#0b0820', hill: '#2a1560' }
} as const
const SUN = ['#ffe27a', '#ff8a5c', '#e0366f'] as const
const HORIZON = 64
const SLATS = [[41, 1.4], [47, 2], [53, 2.7], [59, 3.4]] as const
const GRID = `${[68, 73.5, 81, 91].map((y) => `M0 ${y} H96`).join(' ')} ${[-120, -66, -28, 4, 30, 48, 66, 92, 124, 162, 216].map((x) => `M${48 + (x - 48) * 0.3} ${HORIZON} L${x} 96`).join(' ')}`
const FRONDS = 'M0 0 Q-9 -9 -19 -2 Q-10 -4 0 0 Q-13 -3 -18 9 Q-9 1 0 0 Q-8 4 -8 15 Q-2 7 0 0 Q9 -9 19 -2 Q10 -4 0 0 Q13 -3 18 9 Q9 1 0 0 Q8 4 8 15 Q2 7 0 0 Q-3 -9 -9 -12 Q0 -12 0 0 Q4 -9 10 -11 Q1 -12 0 0 Z'

const Palm = ({ x, y, scale, color }: { x: number; y: number; scale: number; color: string }) => <g transform={`translate(${x} ${y}) scale(${scale} ${Math.abs(scale)})`} fill={color}>
  <path d={FRONDS} stroke={color} strokeWidth="1.2" strokeLinejoin="round" />
  <path d="M-1.4 0 Q5 26 -3 64 H3.5 Q9 26 1.4 0 Z" />
</g>

export const synthThumbnail: Thumbnail = (mode, id) => {
  const { sky, floor, line, palm, hill } = COLORS[mode]
  const shade = (name: string, colors: readonly string[]) => <linearGradient id={`${id}${name}`} x1="0" y1="0" x2="0" y2="1">{colors.map((color, index) => <stop key={color} offset={index / (colors.length - 1)} stopColor={color} />)}</linearGradient>
  return <>
    <defs>
      {shade('sky', sky)}{shade('sun', SUN)}
      <mask id={`${id}slats`} maskUnits="userSpaceOnUse" x="0" y="0" width="96" height="96"><rect width="96" height="96" fill="#ffffff" />{SLATS.map(([y, height]) => <rect key={y} y={y} width="96" height={height} fill="#000000" />)}</mask>
    </defs>
    <rect width="96" height={HORIZON} fill={`url(#${id}sky)`} />
    <circle cx="48" cy="42" r="27" fill={`url(#${id}sun)`} mask={`url(#${id}slats)`} />
    <path d={`M0 ${HORIZON} V57 L9 52 L17 58 L25 55 L34 ${HORIZON} Z M96 ${HORIZON} V56 L86 51 L78 58 L70 55 L62 ${HORIZON} Z`} fill={hill} />
    <rect y={HORIZON} width="96" height={96 - HORIZON} fill={floor} />
    <path d={GRID} stroke={line} strokeWidth="1" fill="none" />
    <Palm x={17} y={32} scale={0.95} color={palm} />
    <Palm x={82} y={42} scale={-0.75} color={palm} />
  </>
}
