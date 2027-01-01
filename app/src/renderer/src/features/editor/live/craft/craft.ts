import type { VisualizerStyle } from '@/lib/api'
import type { CraftStyle } from '../../visualizer'
import type { Colors } from '../art/stage'
import { CRAFTS, type Tone } from '../palette'
import { akira } from './akira'
import { CraftCanvas, type Brush, type Native } from './craftCanvas'
import { dither } from './dither'
import { InkReader, type Inks } from './ink'
import { jelly } from './jelly'
import { riso } from './riso'
import { synth } from './synth'

const BRUSHES: Readonly<Record<CraftStyle, Brush>> = { synth, dither, akira, jelly, riso }

export const isCraft = (style: VisualizerStyle): style is CraftStyle => style in BRUSHES

interface Place { width: number; height: number; unit: number; device: number; origin?: readonly [x: number, y: number]; tinted?: boolean }

export function craftCanvas(g: Native, style: CraftStyle, inks: Inks, { width, height, unit, device, origin = [0, 0], tinted = false }: Place): CraftCanvas {
  return new CraftCanvas({ g, width, height, tinted, inks: new InkReader(inks), grid: { unit, device, origin } }, BRUSHES[style])
}

export function paletteInks(style: CraftStyle, tone: Tone): Inks {
  const colors = CRAFTS[style][tone]
  const [ground, edge, next, accent, ink, aux, label] = (tone === 'dark'
    ? ['#0B0F18', '#8EA0C4', '#8FA6DA', '#6F97FF', '#F2F6FF', '#7FB3C8', '#A9B7D6']
    : ['#E9ECF2', '#8791A6', '#4C63C4', '#2F49D1', '#20242E', '#3F7F97', '#59627A']).map((base) => colors[base])
  return { ground, ink, next, accent, aux, plate: aux, quiet: [edge, label] }
}

export const artInks = ({ ground, ink, hues }: Colors): Inks => ({ ground, ink, hues, accent: hues[2], plate: hues[1] })
