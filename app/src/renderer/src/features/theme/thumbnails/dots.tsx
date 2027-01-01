import type { ReactNode } from 'react'
import type { Mode } from '@/features/theme/theme'
import type { DotGrid } from '@/features/practice/calibration/dotGrid'

export type Thumbnail = (mode: Mode, id: string) => ReactNode

export const SIZE = 96

export function dots<Tone extends string>(cells: number, colors: Readonly<Record<Tone, string>>, ground: Tone, ...layers: readonly DotGrid<Tone>[]): ReactNode {
  return <g shapeRendering="crispEdges" transform={`scale(${SIZE / cells})`}>
    <rect width={cells} height={cells} fill={colors[ground]} />
    {layers.map((grid, layer) => <g key={layer}>{grid.paths().map(([tone, path]) => <path key={tone} fill={colors[tone]} d={path} />)}</g>)}
  </g>
}
