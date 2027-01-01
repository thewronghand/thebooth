import type { CSSProperties, ReactNode } from 'react'
import type { Mode } from '@/features/theme/theme'
import type { CalibrationArtProps } from '@/features/practice/CalibrationArt'
import { COLUMNS, DotGrid, ROWS } from './dotGrid'
import { ARROW, WAVES, type BudPlace, type DotArt } from './shapes'

interface Pose { ready: BudPlace; playing: BudPlace; from: string; approach: string; waves: { x: number; y: number } }

// 외부 제약: Tailwind는 소스에 통째로 적힌 클래스 이름만 찾는다.
const DESK: Pose = { ready: { x: 38, y: 21, up: false }, playing: { x: 26, y: 21, up: false }, from: 'translate(-24px, 0)', approach: 'animate-[calibration-approach_3s_steps(8)_infinite] motion-reduce:animate-none', waves: { x: 41, y: 21 } }
const PHONE: Pose = { ready: { x: 51, y: 48, up: true }, playing: { x: 51, y: 51, up: true }, from: 'translate(0, 6px)', approach: 'animate-[calibration-approach_3s_steps(3)_infinite] motion-reduce:animate-none', waves: { x: 51, y: 37 } }
const GHOST: BudPlace = { x: 14, y: 21, up: false }

function waveGrid<Tone extends string>(arc: readonly number[], { waves, ready }: Pose, tone: Tone): DotGrid<Tone> {
  const grid = new DotGrid<Tone>()
  arc.forEach((far, side) => {
    for (const across of [-side, side]) {
      if (ready.up) grid.dot(waves.x + across, waves.y - far, tone)
      else grid.dot(waves.x + far, waves.y + across, tone)
    }
  })
  return grid
}

export function DotCalibrationArt<Tone extends string>({ art, mode, scene, beep, phone, className }: CalibrationArtProps & { art: DotArt<Tone>; mode: Mode; className: string }) {
  const colors = art.colors[mode]
  const pose = phone ? PHONE : DESK
  const done = scene === 'done'
  const draw = (grid: DotGrid<Tone>): ReactNode => grid.paths().map(([tone, path]) => <path key={tone} fill={colors[tone]} d={path} />)
  const drawThing = (grid: DotGrid<Tone>) => draw(done ? grid.faded() : grid)
  const arrow = new DotGrid<Tone>()
  for (const point of ARROW) arrow.dot(...point, art.arrow)
  return <svg aria-hidden="true" viewBox={`0 0 ${COLUMNS} ${ROWS}`} shapeRendering="crispEdges" className={className} style={{ backgroundColor: colors[art.paper] }}>
    {draw(art.backdrop(phone))}
    {drawThing(phone ? art.phone() : art.mic(scene === 'playing'))}
    {scene === 'ready' && !phone && <>{draw(art.bud(GHOST).faded())}{draw(arrow)}</>}
    <g className={scene === 'ready' ? pose.approach : undefined} style={{ '--calibration-from': pose.from } as CSSProperties}>{drawThing(art.bud(scene === 'playing' ? pose.playing : pose.ready))}</g>
    {scene === 'playing' && <g key={beep}>{WAVES.map((arc, index) => <g key={index}>
      {draw(waveGrid(arc, pose, art.wave.quiet))}
      <g opacity={0} className={beep > 0 ? 'animate-[calibration-ripple-dots_300ms_steps(1)] motion-reduce:animate-none' : undefined} style={{ animationDelay: `${index * 90}ms` }}>{draw(waveGrid(arc, pose, art.wave.loud))}</g>
    </g>)}</g>}
    {done && draw(art.badge())}
  </svg>
}

export function DotThumbnail<Tone extends string>({ art, mode, className }: { art: DotArt<Tone>; mode: Mode; className: string }) {
  const colors = art.colors[mode]
  const layers = [art.backdrop(false), art.mic(true)]
  return <svg aria-hidden="true" viewBox="31 2 58 58" shapeRendering="crispEdges" className={className} style={{ backgroundColor: colors[art.paper] }}>
    {layers.map((grid, layer) => <g key={layer}>{grid.paths().map(([tone, path]) => <path key={tone} fill={colors[tone]} d={path} />)}</g>)}
  </svg>
}
