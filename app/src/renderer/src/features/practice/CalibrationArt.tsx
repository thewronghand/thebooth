import { useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { currentLook, subscribeLook } from '@/features/theme/theme'
import { DotCalibrationArt } from './calibration/DotCalibrationArt'
import { RPG_ART } from './calibration/rpgArt'
import { TERMINAL_ART } from './calibration/terminalArt'

export type CalibrationScene = 'ready' | 'playing' | 'done'
export interface CalibrationArtProps { scene: CalibrationScene; beep: number; phone: boolean }

interface Point { x: number; y: number }
interface Pose { ready: Point; playing: Point; turn: number; from: string; waves: Point }

const DESK: Pose = { ready: { x: 150, y: 90 }, playing: { x: 118, y: 90 }, turn: 0, from: 'translate(-80px, -16px) rotate(-14deg)', waves: { x: 160, y: 89 } }
const PHONE: Pose = { ready: { x: 205, y: 184 }, playing: { x: 205, y: 198 }, turn: -90, from: 'translate(0, 24px)', waves: { x: 205, y: 155 } }
const RIPPLES = [10, 20, 30]

function Earbud() {
  return <>
    <path d="M18 -13 C31 -17 41 -14 43 -5 C45 6 37 14 24 14 Z" className="fill-brand-400" />
    <rect x="-23" y="-10" width="25" height="95" rx="12.5" className="fill-white" />
    <circle cx="1" cy="-2" r="25" className="fill-white" />
    <rect x="-13" y="34" width="5" height="36" rx="2.5" className="fill-brand-300" />
  </>
}

function DeskMic({ live }: { live: boolean }) {
  return <g transform="translate(236 34)">
    <rect x="-5" y="136" width="10" height="42" className="fill-brand-900" />
    <rect x="-44" y="172" width="88" height="12" rx="6" className="fill-brand-900" />
    <rect x="-34" y="0" width="68" height="142" rx="34" className="fill-brand-600" />
    <path d="M-34 34 A34 34 0 0 1 34 34 V72 H-34 Z" className="fill-brand-300" />
    <path d="M-18 28 H18 M-18 42 H18 M-18 56 H18" strokeWidth="4" strokeLinecap="round" className="stroke-brand-600" />
    <circle cx="0" cy="102" r="7" className={live ? 'fill-green-500' : 'fill-brand-200'} />
  </g>
}

function Phone() {
  return <>
    <rect x="112" y="-160" width="136" height="282" rx="26" className="fill-brand-900" />
    <rect x="118" y="-154" width="124" height="270" rx="21" className="fill-brand-600" />
    <rect x="162" y="103" width="36" height="4" rx="2" className="fill-brand-200" />
    <rect x="168" y="118" width="24" height="3" rx="1.5" className="fill-brand-400" />
    <circle cx="205" cy="119.5" r="2.2" className="fill-brand-200" />
    <circle cx="205" cy="119.5" r="9" fill="none" strokeWidth="2.5" className="stroke-brand-500" />
  </>
}

function Waves({ at, turn, sounding }: { at: Point; turn: number; sounding: boolean }) {
  return <g transform={`translate(${at.x} ${at.y}) rotate(${turn})`} fill="none" strokeWidth="4" strokeLinecap="round" className="stroke-brand-600">
    {RIPPLES.map((radius, index) => <path key={radius} d={`M${radius * 0.7} ${-radius * 0.8} A${radius} ${radius} 0 0 1 ${radius * 0.7} ${radius * 0.8}`} opacity={0.25} className={sounding ? 'animate-[calibration-ripple_600ms_ease-out_both] motion-reduce:animate-none' : undefined} style={{ animationDelay: `${index * 90}ms` }} />)}
  </g>
}

function Approach() {
  return <>
    <g transform="translate(70 74) rotate(-14)" opacity=".35"><Earbud /></g>
    <g fill="none" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" className="stroke-brand-500">
      <path d="M104 48 C122 36 138 38 148 52" strokeDasharray="1 8" />
      <path d="M150 42 L150 55 L137 54" />
    </g>
  </>
}

function Done({ children }: { children: ReactNode }) {
  return <>
    <g opacity=".3">{children}</g>
    <circle cx="180" cy="112" r="50" className="fill-white" />
    <circle cx="180" cy="112" r="38" className="fill-brand-600" />
    <path d="M163 113 L175 125 L198 100" fill="none" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" className="stroke-white" />
  </>
}

function SmoothCalibrationArt({ scene, beep, phone, className }: CalibrationArtProps & { className: string }) {
  const pose = phone ? PHONE : DESK
  const bud = scene === 'playing' ? pose.playing : pose.ready
  const things = <>
    {phone ? <Phone /> : <DeskMic live={scene === 'playing'} />}
    {scene === 'ready' && !phone && <Approach />}
    <g transform={`translate(${bud.x} ${bud.y})`}>
      <g className={scene === 'ready' ? 'animate-[calibration-approach_3s_ease-in-out_infinite] motion-reduce:animate-none' : undefined} style={{ '--calibration-from': pose.from } as CSSProperties}>
        <g transform={`rotate(${pose.turn})`}><Earbud /></g>
      </g>
    </g>
  </>
  return <svg aria-hidden="true" viewBox="0 0 360 240" className={`rounded-2xl bg-brand-200/80 ${className}`}>
    {scene === 'done' ? <Done>{things}</Done> : things}
    {scene === 'playing' && <Waves key={beep} at={pose.waves} turn={pose.turn} sounding={beep > 0} />}
  </svg>
}

const FRAME = 'mx-auto block w-full max-w-90 [@media(max-height:560px)]:w-1/2 [@media(max-height:560px)]:shrink-0'

export function CalibrationArt(props: CalibrationArtProps) {
  const { theme, mode } = useSyncExternalStore(subscribeLook, currentLook, currentLook)
  if (theme === 'terminal') return <DotCalibrationArt art={TERMINAL_ART} mode={mode} className={FRAME} {...props} />
  if (theme === 'rpg') return <DotCalibrationArt art={RPG_ART} mode={mode} className={FRAME} {...props} />
  return <SmoothCalibrationArt className={FRAME} {...props} />
}
