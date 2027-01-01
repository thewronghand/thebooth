import type { Thumbnail } from './dots'

const COLORS = {
  light: { ground: '#f6f0f1', ink: '#b01e5c', city: '#1b181a', lamp: '#f6f0f1' },
  dark: { ground: '#1b181a', ink: '#e0709b', city: '#0c0a0b', lamp: '#f6f0f1' }
} as const
const CITY = 'M0 62 V40 H8 V31 H17 V44 H22 V22 H26 V16 H28 V22 H34 V37 H40 V48 H47 V34 H55 V46 H60 V27 H65 V19 H71 V27 H74 V41 H80 V33 H89 V43 H96 V62 Z'
const LAMPS = [[3, 46], [3, 52], [11, 36], [11, 48], [25, 28], [29, 28], [25, 40], [29, 52], [50, 39], [50, 51], [64, 32], [69, 32], [64, 44], [69, 50], [84, 38], [84, 50], [91, 48]] as const
const TRAILS = [
  ['M-4 97 C26 92 52 82 55 62 C52 76 30 84 -4 86 Z', 'ink'],
  ['M12 100 C40 94 56 82 56.6 62 C60 84 48 96 34 100 Z', 'lamp'],
  ['M48 100 C60 90 62 78 58 62 C68 78 70 90 66 100 Z', 'ink'],
  ['M82 100 C80 86 72 74 59 62 C76 70 90 84 96 100 Z', 'ink']
] as const

export const akiraThumbnail: Thumbnail = (mode) => {
  const { ground, ink, city, lamp } = COLORS[mode]
  const tones = { ink, lamp }
  return <>
    <rect width="96" height="96" fill={ground} />
    <circle cx="48" cy="38" r="31" fill={ink} />
    <path d="M0 10 H14 M19 10 H24 M78 8 H96 M0 17 H7 M86 15 H96" stroke={ink} strokeWidth="2" />
    <path d={CITY} fill={city} stroke={ground} strokeWidth="1.2" />
    {LAMPS.map(([x, y]) => <rect key={`${x},${y}`} x={x} y={y} width="2.4" height="3" fill={ink} />)}
    <rect y="62" width="96" height="34" fill={city} />
    {TRAILS.map(([path, tone]) => <path key={path} d={path} fill={tones[tone]} />)}
    <path d="M0 62 H96" stroke={ink} strokeWidth="1.5" />
    <circle cx="57" cy="62" r="3.2" fill={lamp} />
  </>
}
