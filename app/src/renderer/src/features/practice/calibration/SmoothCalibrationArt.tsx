import { useId, type CSSProperties, type ReactNode } from 'react'
import type { Mode } from '@/features/theme/theme'
import type { CalibrationArtProps, CalibrationScene } from '@/features/practice/CalibrationArt'
import type { Paint, Plate, SmoothArt, SmoothStyle } from './smoothStyle'

interface Point { x: number; y: number }
interface Pose { ready: Point; playing: Point; turn: number; from: string; waves: Point }

const DESK: Pose = { ready: { x: 150, y: 90 }, playing: { x: 118, y: 90 }, turn: 0, from: 'translate(-80px, -16px) rotate(-14deg)', waves: { x: 160, y: 89 } }
const PHONE: Pose = { ready: { x: 205, y: 184 }, playing: { x: 205, y: 198 }, turn: -90, from: 'translate(0, 24px)', waves: { x: 205, y: 155 } }
const RIPPLES = [10, 20, 30]

const TIP = 'M18 -13 C31 -17 41 -14 43 -5 C45 6 37 14 24 14 Z'
const ROUND = { strokeLinecap: 'round', strokeLinejoin: 'round' } as const

function Earbud({ paint }: { paint: Paint }) {
  return <>
    {paint.tipEdge && <path d={TIP} strokeLinejoin="round" {...paint.tipEdge} />}
    {paint.tip && <path d={TIP} {...paint.tip} />}
    {paint.budEdge && <g {...paint.budEdge}><rect x="-23" y="-10" width="25" height="95" rx="12.5" /><circle cx="1" cy="-2" r="25" /></g>}
    {paint.bud && <g {...paint.bud}><rect x="-23" y="-10" width="25" height="95" rx="12.5" /><circle cx="1" cy="-2" r="25" /></g>}
    {paint.slit && <rect x="-13" y="34" width="5" height="36" rx="2.5" {...paint.slit} />}
    {paint.budGloss && <g {...paint.budGloss}><ellipse cx="-7" cy="-14" rx="9" ry="5" transform="rotate(-32 -7 -14)" /><rect x="-18" y="24" width="4" height="44" rx="2" /></g>}
  </>
}

export function DeskMic({ paint, live }: { paint: Paint; live: boolean }) {
  const lamp = live ? paint.lampLive ?? paint.lamp : paint.lamp
  return <g transform="translate(236 34)">
    {paint.standEdge && <g strokeLinejoin="round" {...paint.standEdge}><rect x="-5" y="136" width="10" height="42" /><rect x="-44" y="172" width="88" height="12" rx="6" /></g>}
    {paint.stand && <g {...paint.stand}><rect x="-5" y="136" width="10" height="42" /><rect x="-44" y="172" width="88" height="12" rx="6" /></g>}
    {paint.micEdge && <rect x="-34" y="0" width="68" height="142" rx="34" {...paint.micEdge} />}
    {paint.mic && <rect x="-34" y="0" width="68" height="142" rx="34" {...paint.mic} />}
    {paint.grille && <path d="M-34 34 A34 34 0 0 1 34 34 V72 H-34 Z" {...paint.grille} />}
    {paint.mesh && <path d="M-18 28 H18 M-18 42 H18 M-18 56 H18" strokeWidth="4" strokeLinecap="round" {...paint.mesh} />}
    {paint.micGloss && <g {...paint.micGloss}><rect x="-26" y="26" width="8" height="38" rx="4" /><circle cx="-20" cy="16" r="4.5" /><rect x="-26" y="84" width="6" height="26" rx="3" /></g>}
    {lamp && <circle cx="0" cy="102" r="7" {...lamp} />}
  </g>
}

function Phone({ paint }: { paint: Paint }) {
  return <>
    {paint.shellEdge && <rect x="112" y="-160" width="136" height="282" rx="26" {...paint.shellEdge} />}
    {paint.shell && <rect x="112" y="-160" width="136" height="282" rx="26" {...paint.shell} />}
    {paint.screen && <rect x="118" y="-154" width="124" height="270" rx="21" {...paint.screen} />}
    {paint.screenGloss && <path d="M128 -10 V84 M138 -10 V40" strokeWidth="6" strokeLinecap="round" {...paint.screenGloss} />}
    {paint.bar && <rect x="162" y="103" width="36" height="4" rx="2" {...paint.bar} />}
    {paint.port && <rect x="168" y="118" width="24" height="3" rx="1.5" {...paint.port} />}
    {paint.target && <circle cx="205" cy="119.5" r="9" fill="none" strokeWidth="2.5" {...paint.target} />}
    {paint.hole && <circle cx="205" cy="119.5" r="2.2" {...paint.hole} />}
  </>
}

const ripple = (radius: number) => `M${radius * 0.7} ${-radius * 0.8} A${radius} ${radius} 0 0 1 ${radius * 0.7} ${radius * 0.8}`

function Waves({ at, turn, sounding, paint }: { at: Point; turn: number; sounding: boolean; paint: Paint }) {
  const loud = paint.waveLoud
  return <g transform={`translate(${at.x} ${at.y}) rotate(${turn})`} fill="none" strokeWidth="4" strokeLinecap="round">
    {RIPPLES.map((radius, index) => {
      const style = { animationDelay: `${index * 90}ms` }
      if (!loud) return <path key={radius} d={ripple(radius)} opacity={0.25} {...paint.wave} className={sounding ? 'animate-[calibration-ripple_600ms_ease-out_both] motion-reduce:animate-none' : undefined} style={style} />
      return <g key={radius}>
        <path d={ripple(radius)} {...paint.wave} />
        <path d={ripple(radius)} {...loud} opacity={0} className={sounding ? 'animate-[calibration-ripple-dots_300ms_steps(1)] motion-reduce:animate-none' : undefined} style={style} />
      </g>
    })}
  </g>
}

function Approach({ plate: { paint, ghost }, style }: { plate: Plate; style: SmoothStyle }) {
  return <>
    <g transform="translate(70 74) rotate(-14)" {...style.ghost}><Earbud paint={ghost ?? paint} /></g>
    {paint.arrow && <g fill="none" strokeWidth="3.5" {...ROUND} {...paint.arrow}>
      <path d="M104 48 C122 36 138 38 148 52" strokeDasharray="1 8" />
      <path d="M150 42 L150 55 L137 54" />
    </g>}
  </>
}

function Badge({ paint }: { paint: Paint }) {
  return <>
    {paint.badgeRim && <circle cx="180" cy="112" r="50" {...paint.badgeRim} />}
    {paint.badge && <circle cx="180" cy="112" r="38" {...paint.badge} />}
    {paint.badgeGloss && <ellipse cx="164" cy="91" rx="13" ry="6.5" transform="rotate(-34 164 91)" {...paint.badgeGloss} />}
    {paint.check && <path d="M163 113 L175 125 L198 100" fill="none" strokeWidth="7" {...ROUND} {...paint.check} />}
  </>
}

function PlateScene({ plate, style, scene, beep, phone }: { plate: Plate; style: SmoothStyle; scene: CalibrationScene; beep: number; phone: boolean }) {
  const { paint } = plate
  const pose = phone ? PHONE : DESK
  const bud = scene === 'playing' ? pose.playing : pose.ready
  const things: ReactNode = <>
    {phone ? <Phone paint={paint} /> : <DeskMic paint={paint} live={scene === 'playing'} />}
    {scene === 'ready' && !phone && <Approach plate={plate} style={style} />}
    <g transform={`translate(${bud.x} ${bud.y})`}>
      <g className={scene === 'ready' ? 'animate-[calibration-approach_3s_ease-in-out_infinite] motion-reduce:animate-none' : undefined} style={{ '--calibration-from': pose.from } as CSSProperties}>
        <g transform={`rotate(${pose.turn})`}><Earbud paint={paint} /></g>
      </g>
    </g>
  </>
  return <g {...plate.group}>
    {plate.backdrop?.({ phone, done: scene === 'done' })}
    {scene === 'done' ? <><g {...style.faded}>{things}</g><Badge paint={paint} /></> : things}
    {scene === 'playing' && <Waves key={beep} at={pose.waves} turn={pose.turn} sounding={beep > 0} paint={paint} />}
  </g>
}

interface Props { art: SmoothArt; mode: Mode; className: string }

export function SmoothCalibrationArt({ art, mode, scene, beep, phone, className }: CalibrationArtProps & Props) {
  const style = art(mode, useId())
  return <svg aria-hidden="true" viewBox="0 0 360 240" className={`isolate rounded-2xl ${className}`} style={{ background: style.paper }}>
    {style.defs}
    {style.backdrop?.({ phone, done: scene === 'done' })}
    {style.plates.map((plate, index) => <PlateScene key={index} plate={plate} style={style} scene={scene} beep={beep} phone={phone} />)}
  </svg>
}

export function SmoothThumbnail({ art, mode, className }: Props) {
  const style = art(mode, useId())
  return <svg aria-hidden="true" viewBox="132 20 208 208" className={`isolate ${className}`} style={{ background: style.paper }}>
    {style.defs}
    {style.backdrop?.({ phone: false, done: false })}
    {style.plates.map(({ paint, group, backdrop }, index) => <g key={index} {...group}>{backdrop?.({ phone: false, done: false })}<DeskMic paint={paint} live /></g>)}
  </svg>
}
