import type { Thumbnail } from './dots'

const COLORS = {
  light: { ground: '#fdecef', drop: '#f9d3db', top: '#f9b9c6', bottom: '#e2748d', rim: '#cf5f7b', deep: '#b94a69', shadow: '#f3bcc8' },
  dark: { ground: '#3a242b', drop: '#523039', top: '#f5bac7', bottom: '#cf6c86', rim: '#a34a62', deep: '#7c2c42', shadow: '#291920' }
} as const

const Bear = ({ grow }: { grow: number }) => <>
  {[[30, 22, 8], [66, 22, 8], [48, 33, 21], [25, 58, 8.5], [71, 58, 8.5], [35, 80, 10.5], [61, 80, 10.5]].map(([x, y, r]) => <circle key={`${x},${y}`} cx={x} cy={y} r={r + grow} />)}
  <ellipse cx="48" cy="64" rx={21 + grow} ry={20 + grow} />
</>

export const jellyThumbnail: Thumbnail = (mode, id) => {
  const { ground, drop, top, bottom, rim, deep, shadow } = COLORS[mode]
  return <>
    <defs><linearGradient id={`${id}body`} gradientUnits="userSpaceOnUse" x1="0" y1="12" x2="0" y2="92"><stop offset="0" stopColor={top} /><stop offset="1" stopColor={bottom} /></linearGradient></defs>
    <rect width="96" height="96" fill={ground} />
    <g fill={drop}><circle cx="10" cy="34" r="6" /><circle cx="86" cy="36" r="4" /><circle cx="88" cy="12" r="8" /><circle cx="9" cy="78" r="3.5" /><circle cx="14" cy="10" r="3" /></g>
    <ellipse cx="48" cy="90" rx="34" ry="4.5" fill={shadow} />
    <g fill={rim}><Bear grow={2} /></g>
    <g fill={`url(#${id}body)`}><Bear grow={0} /></g>
    <g fill={deep} opacity="0.3"><circle cx="30" cy="22" r="4" /><circle cx="66" cy="22" r="4" /><ellipse cx="48" cy="66" rx="12.5" ry="12" /><circle cx="35" cy="82" r="5" /><circle cx="61" cy="82" r="5" /></g>
    <ellipse cx="48" cy="40" rx="9.5" ry="7.5" fill="#ffffff" opacity="0.45" />
    <g fill={deep}><circle cx="39" cy="31" r="2.8" /><circle cx="57" cy="31" r="2.8" /><ellipse cx="48" cy="37" rx="3.2" ry="2.3" /></g>
    <path d="M44 42 Q46.5 44.5 48 42 Q49.5 44.5 52 42" stroke={deep} strokeWidth="1.8" strokeLinecap="round" fill="none" />
    <g fill="#ffffff" opacity="0.85">
      <ellipse cx="37" cy="20" rx="6.5" ry="3" transform="rotate(-28 37 20)" /><circle cx="29" cy="26.5" r="1.7" />
      <ellipse cx="33" cy="55" rx="2.8" ry="6" transform="rotate(18 33 55)" /><circle cx="31.5" cy="65" r="1.6" />
      <ellipse cx="22.5" cy="54.5" rx="2.6" ry="1.6" transform="rotate(-35 22.5 54.5)" /><ellipse cx="68.5" cy="54.5" rx="2.6" ry="1.6" transform="rotate(-35 68.5 54.5)" />
      <ellipse cx="30.5" cy="75.5" rx="3" ry="1.7" transform="rotate(-35 30.5 75.5)" /><ellipse cx="57" cy="75.5" rx="3" ry="1.7" transform="rotate(-35 57 75.5)" />
    </g>
  </>
}
