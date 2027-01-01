import type { Thumbnail } from './dots'

const COLORS = {
  light: { paper: '#eceef3', blue: '#3f72b2', pink: '#ee78ac', blend: 'multiply' },
  dark: { paper: '#1c1b30', blue: '#7fa9d6', pink: '#d0608f', blend: 'screen' }
} as const
const CHERRIES = [[32, 66], [66, 61]] as const

const shade = (x: number, y: number) => `M${x + 16.45} ${y - 9.5} A19 19 0 0 1 ${x - 9.5} ${y + 16.45} A44 44 0 0 0 ${x + 16.45} ${y - 9.5} Z`
const shines = (shift: number) => CHERRIES.map(([x, y]) => <ellipse key={x} cx={x - 7 - shift} cy={y - 9 - shift / 2} rx="5" ry="3" transform={`rotate(-38 ${x - 7 - shift} ${y - 9 - shift / 2})`} />)

export const risoThumbnail: Thumbnail = (mode, id) => {
  const { paper, blue, pink, blend } = COLORS[mode]
  return <>
    <defs><pattern id={`${id}dots`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(20)"><circle cx="2" cy="2" r="1.25" fill={pink} /></pattern></defs>
    <rect width="96" height="96" fill={paper} />
    <g style={{ mixBlendMode: blend }}>
      <rect x="8" y="8" width="80" height="80" fill={`url(#${id}dots)`} opacity="0.55" />
      <g fill={pink}>{CHERRIES.map(([x, y]) => <circle key={x} cx={x} cy={y} r="19" />)}</g>
      {mode === 'light' && <g fill="#ffffff">{shines(0)}</g>}
    </g>
    <g transform="translate(2.5 2)" style={{ mixBlendMode: blend }}>
      <path d="M32 50 C34 34 44 20 58 12 C60 26 64 36 66 44" stroke={blue} strokeWidth="3.6" strokeLinecap="round" fill="none" />
      <path d="M57 13 C66 4 82 6 90 18 C78 26 64 24 57 13 Z" fill={blue} />
      <g stroke={blue} strokeWidth="2.4" fill="none">{CHERRIES.map(([x, y]) => <circle key={x} cx={x} cy={y} r="19" />)}</g>
      <g fill={blue}>{CHERRIES.map(([x, y]) => <path key={x} d={shade(x, y)} />)}{mode === 'dark' && shines(2)}</g>
    </g>
  </>
}
