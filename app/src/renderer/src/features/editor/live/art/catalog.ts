import { fieldNote, isobar, tally } from './atlas'
import { census, halftone } from './charts'
import { berries, form, roots, starwords } from './future'
import { keys, ledger, monotype } from './keys'
import { gel, glide, paperRoll, ridgePrint, spectrumInk, stereoTrace, stringArt } from './meters'
import { arcs, listeningScore, thread, unravel } from './notes'
import { curtain, drift, kurage } from './lights'
import { flow, plexus, rhythmScore, starChart, trace, tracker } from './scenes'
import type { Drawing } from './stage'
import type { Track } from './track'
import { scatter, tumbler } from './type'
import type { SmallView, SquareView } from '@/lib/api'
import type { PaintStyle } from '../../visualizer'

export type ArtView = Exclude<SmallView, 'off' | 'ring' | 'spectrum' | 'ridge' | 'wave'>
export type Piece = (track: Track) => Drawing

export const STEPPED: ReadonlySet<SquareView> = new Set<ArtView>(['curtain', 'kurage', 'drift', 'starwords', 'berries'])
export const readsBack = (view: ArtView, style: PaintStyle): boolean => style === 'dither' || STEPPED.has(view)

export const PIECES: Readonly<Record<ArtView, Piece>> = {
  curtain,
  kurage,
  drift,
  string: stringArt,
  ridge_print: ridgePrint,
  spectrum_ink: spectrumInk,
  vector: stereoTrace,
  glide,
  polygraph: paperRoll,
  radiant: gel,
  tracker,
  plexus,
  trace,
  score: rhythmScore,
  flow,
  starwords,
  berries,
  roots,
  form,
  constellation: starChart,
  scatter,
  tumbler,
  halftone,
  census,
  isobar,
  tally,
  field_note: fieldNote,
  thread,
  unravel,
  listening_score: listeningScore,
  arcs,
  ledger,
  monotype,
  keys
}
