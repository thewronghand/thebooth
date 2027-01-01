import type { Thumbnail } from './dots'

const COLORS = {
  light: { ground: '#dfeafb', far: '#b9d1f5', near: '#8fb5ee', note: '#285695', shine: '#4f86d3' },
  dark: { ground: '#1b2942', far: '#2b4168', near: '#3c5f99', note: '#e1ecfd', shine: '#a9c8f7' }
} as const
const BARS = [[6, 62, 20], [30, 50, 16], [50, 70, 24], [78, 56, 24], [-8, 30, 22], [62, 24, 40], [20, 80, 22]] as const

export const defaultThumbnail: Thumbnail = (mode) => {
  const { ground, far, near, note, shine } = COLORS[mode]
  return <>
    <rect width="96" height="96" fill={ground} />
    {BARS.map(([x, y, width], index) => <rect key={index} x={x} y={y} width={width} height="7" rx="3.5" fill={index % 2 ? near : far} />)}
    <g fill={note}>
      <ellipse cx="33" cy="70" rx="11.5" ry="9" transform="rotate(-18 33 70)" />
      <ellipse cx="66" cy="62" rx="11.5" ry="9" transform="rotate(-18 66 62)" />
      <path d="M37.5 29 Q37.5 25.5 41 24.6 L73 17 Q77 16 77 20 V62 H70.5 V37 L44 43.3 V70 H37.5 Z" />
    </g>
    <path d="M44 31.5 L70.5 25.2" stroke={shine} strokeWidth="4" strokeLinecap="round" />
  </>
}
