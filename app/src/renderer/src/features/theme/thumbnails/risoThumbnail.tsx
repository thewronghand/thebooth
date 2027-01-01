import type { Thumbnail } from './dots'

const COLORS = {
  light: { paper: '#eceef3', blue: '#3f72b2', pink: '#ee78ac', blend: 'multiply' },
  dark: { paper: '#1c1b30', blue: '#7fa9d6', pink: '#d0608f', blend: 'screen' }
} as const
const PETALS = [0, 45, 90, 135, 180, 225, 270, 315]
const LEAVES = 'M50 96 C50 84 50 76 49 64 M49.5 88 C36 90 26 84 20 72 C34 70 46 76 49.5 88 Z M50 82 C60 82 71 77 76 65 C63 64 53 70 50 82 Z'

export const risoThumbnail: Thumbnail = (mode, id) => {
  const { paper, blue, pink, blend } = COLORS[mode]
  const screen = (name: string, ink: string, radius: number, turn: number) => <pattern id={`${id}${name}`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform={`rotate(${turn})`}><circle cx="2" cy="2" r={radius} fill={ink} /></pattern>
  const petals = PETALS.map((turn) => <ellipse key={turn} cx="48" cy="21" rx="8.6" ry="14" transform={`rotate(${turn} 48 41)`} />)
  return <>
    <defs>{screen('pale', pink, 1.1, 20)}{screen('tint', blue, 1.25, 45)}</defs>
    <rect width="96" height="96" fill={paper} />
    <g style={{ mixBlendMode: blend }}>
      <circle cx="66" cy="30" r="34" fill={`url(#${id}pale)`} />
      <g fill={pink}>{petals}</g>
      <path d={LEAVES} fill={`url(#${id}pale)`} />
    </g>
    <g transform="translate(3 2.5)" style={{ mixBlendMode: blend }}>
      <g fill={`url(#${id}tint)`} stroke={blue} strokeWidth="1.6">{petals}</g>
      <circle cx="48" cy="41" r="9.5" fill={blue} />
      <path d={LEAVES} fill={blue} stroke={blue} strokeWidth="3" strokeLinejoin="round" />
    </g>
  </>
}
