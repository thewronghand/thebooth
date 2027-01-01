import type { Thumbnail } from './dots'

const COLORS = {
  light: { far: '#fff8f9', near: '#fbdbe1', shadow: '#eeaebc' },
  dark: { far: '#2b1a20', near: '#4a2f38', shadow: '#24151a' }
} as const
const TINTS = {
  pink: ['#f48fa8', '#cf5f7b'],
  yellow: ['#ffd27a', '#dd9a35'],
  green: ['#9fdcc0', '#55a884'],
  violet: ['#b9b4f2', '#7b73cc'],
  orange: ['#ffb38a', '#dd7848']
} as const
const BEAN = 'M-17 1 C-17 -9 -10 -12 -4 -10 C-1 -9 1 -9 4 -10 C10 -12 17 -9 17 1 C17 10 9 12 0 12 C-9 12 -17 10 -17 1 Z'

interface Bean { x: number; y: number; turn: number; scale: number; haze: number; tint: keyof typeof TINTS }

const BEANS: readonly Bean[] = [
  { x: 12, y: 14, turn: -20, scale: 0.3, haze: 0.55, tint: 'violet' },
  { x: 31, y: 11, turn: 25, scale: 0.28, haze: 0.58, tint: 'orange' },
  { x: 50, y: 14, turn: -8, scale: 0.31, haze: 0.55, tint: 'green' },
  { x: 70, y: 11, turn: 30, scale: 0.28, haze: 0.58, tint: 'pink' },
  { x: 88, y: 15, turn: -25, scale: 0.32, haze: 0.53, tint: 'yellow' },
  { x: 22, y: 26, turn: 18, scale: 0.52, haze: 0.3, tint: 'yellow' },
  { x: 47, y: 29, turn: -28, scale: 0.55, haze: 0.27, tint: 'pink' },
  { x: 74, y: 27, turn: 12, scale: 0.54, haze: 0.29, tint: 'violet' },
  { x: 6, y: 44, turn: -35, scale: 0.9, haze: 0.08, tint: 'green' },
  { x: 80, y: 49, turn: -22, scale: 1, haze: 0, tint: 'orange' },
  { x: 38, y: 64, turn: -16, scale: 1.75, haze: 0, tint: 'pink' },
  { x: 86, y: 90, turn: 24, scale: 1.7, haze: 0, tint: 'violet' },
  { x: 8, y: 97, turn: 16, scale: 1.3, haze: 0, tint: 'yellow' }
]

export const jellyThumbnail: Thumbnail = (mode, id) => {
  const { far, near, shadow } = COLORS[mode]
  return <>
    <defs><linearGradient id={`${id}floor`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={far} /><stop offset="0.75" stopColor={near} /></linearGradient></defs>
    <rect width="96" height="96" fill={`url(#${id}floor)`} />
    {BEANS.map(({ x, y, turn, scale, haze, tint: name }) => {
      const [fill, rim] = TINTS[name]
      return <g key={`${x},${y}`} transform={`translate(${x} ${y}) scale(${scale})`}>
        <ellipse cx="2" cy="12.5" rx="16" ry="4" fill={shadow} opacity={1 - haze} />
        <g transform={`rotate(${turn})`}>
          <path d={BEAN} fill={fill} stroke={rim} strokeWidth="2" />
          <path d="M-15 2 C-10 9 8 10 15 2 C14 9 8 10.6 0 10.6 C-8 10.6 -14 9 -15 2 Z" fill={rim} opacity="0.4" />
          <path d="M-14.6 0 C-14.6 -7.4 -9.6 -9.8 -4.6 -8.2 C-1 -7 1 -7 4.6 -8.2 C9.6 -9.8 14.6 -7.4 14.6 0 C8 4 -8 4 -14.6 0 Z" fill="#ffffff" opacity="0.28" />
          <path d="M-11 -2.5 Q-10 -6.2 -5.6 -6" stroke="#ffffff" strokeWidth="2.8" strokeLinecap="round" fill="none" opacity="0.95" />
          <circle cx="-0.6" cy="-4.4" r="1.3" fill="#ffffff" opacity="0.95" />
          {haze > 0 && <path d={BEAN} fill={far} stroke={far} strokeWidth="2.4" opacity={haze} />}
        </g>
      </g>
    })}
  </>
}
