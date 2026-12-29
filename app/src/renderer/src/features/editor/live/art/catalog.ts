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
import type { SmallView } from '@/lib/api'

export type ArtView = Exclude<SmallView, 'off' | 'ring' | 'spectrum' | 'ridge' | 'wave'>
export type Piece = (track: Track) => Drawing

export const PIECES: Readonly<Record<ArtView, Piece>> = {
  curtain: curtain,
  kurage: kurage,
  drift: drift,
  string: stringArt,
  ridge_print: ridgePrint,
  spectrum_ink: spectrumInk,
  vector: stereoTrace,
  glide: glide,
  polygraph: paperRoll,
  radiant: gel,
  tracker: tracker,
  plexus: plexus,
  trace: trace,
  score: rhythmScore,
  flow: flow,
  starwords: starwords,
  berries: berries,
  roots: roots,
  form: form,
  constellation: starChart,
  scatter: scatter,
  tumbler: tumbler,
  halftone: halftone,
  census: census,
  isobar: isobar,
  tally: tally,
  field_note: fieldNote,
  thread: thread,
  unravel: unravel,
  listening_score: listeningScore,
  arcs: arcs,
  ledger: ledger,
  monotype: monotype,
  keys: keys
}
