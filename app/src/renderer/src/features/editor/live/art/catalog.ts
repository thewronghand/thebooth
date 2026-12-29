import { fieldNote, isobar, tally } from './atlas'
import { census, halftone } from './charts'
import { berries, form, roots, starwords } from './future'
import { keys, ledger, monotype } from './keys'
import { gel, glide, paperRoll, ridgePrint, spectrumGlow, stereoTrace, stringArt } from './meters'
import { arcs, listeningScore, thread, unravel } from './notes'
import { curtain, drift, kurage } from './lights'
import { flow, plexus, rhythmScore, starChart, trace, tracker } from './scenes'
import type { Colors, Drawing } from './stage'
import type { Track } from './track'
import { scatter, tumbler } from './type'
import type { SmallView } from '@/lib/api'

export type ArtView = Exclude<SmallView, 'off' | 'ring' | 'spectrum' | 'ridge' | 'wave'>
export interface Piece { colors: Colors; make: (track: Track) => Drawing }
const piece = (make: Piece['make'], ground: string, ink: string, ...hues: string[]): Piece => ({ make, colors: { ground, ink, hues } })

export const PIECES: Readonly<Record<ArtView, Piece>> = {
  curtain: piece(curtain, '#0f0f11', '#ffffff', '#0b6b58', '#2fe6a0', '#7de8e0', '#8f6bff', '#e85cc8'),
  kurage: piece(kurage, '#0f0f11', '#ffffff', '#28309c', '#5a78ff', '#c46bff', '#ff7fb0', '#ffd9a8'),
  drift: piece(drift, '#0f0f11', '#ffffff', '#0c3f8f', '#1fb6d6', '#f2e6c9', '#ff8f5a', '#c9306b'),
  string: piece(stringArt, '#ece7dc', '#1b1a1c', '#d9461f', '#d9461f'),
  ridge_print: piece(ridgePrint, '#ece7dc', '#1b1a1c', '#e2461f', '#e2461f'),
  spectrum_glow: piece(spectrumGlow, '#10100f', '#ece8dc', '#ff5a36', '#ff5a36'),
  vector: piece(stereoTrace, '#10100f', '#ece8dc', '#a8604e', '#a8604e'),
  glide: piece(glide, '#10100f', '#ece8dc', '#ff5a36', '#ff5a36'),
  polygraph: piece(paperRoll, '#10100f', '#ece8dc', '#ff5a36', '#d9a441', '#6f93cf', '#ece8dc', '#4fa587', '#b076ad'),
  radiant: piece(gel, '#10100f', '#ece8dc', '#24406e', '#7f9cc8', '#f2d3c4'),
  tracker: piece(tracker, '#10100f', '#ece8dc', '#ff5a36', '#ff5a36'),
  plexus: piece(plexus, '#10100f', '#ece8dc', '#ff5a36', '#ff5a36'),
  trace: piece(trace, '#10100f', '#ece8dc', '#ff5a36', '#ff5a36'),
  score: piece(rhythmScore, '#10100f', '#ece8dc', '#ff5a36', '#ff5a36'),
  flow: piece(flow, '#10100f', '#ece8dc', '#ff5a36', '#ff5a36'),
  starwords: piece(starwords, '#14060f', '#fff0d2', '#f7b9d8', '#e8468f', '#c01a63', '#ff7a35', '#ffc58a'),
  berries: piece(berries, '#10100f', '#ece8dc', '#2a1050', '#4a2391', '#6a35b8', '#7440c4'),
  roots: piece(roots, '#10100f', '#ece8dc', '#55c488', '#2f7f94'),
  form: piece(form, '#10100f', '#ece8dc', '#3a2030', '#8a4f78', '#e0718c'),
  constellation: piece(starChart, '#10100f', '#ece8dc', '#ff5a36', '#ff5a36'),
  scatter: piece(scatter, '#10100f', '#ece8dc', '#ff5a36', '#ff5a36'),
  tumbler: piece(tumbler, '#10100f', '#ece8dc', '#ff5a36', '#ff5a36'),
  halftone: piece(halftone, '#10100f', '#ece8dc', '#5e2c20', '#ff5a36', '#ece8dc'),
  census: piece(census, '#10100f', '#ece8dc', '#1d4735', '#3a8a63', '#a5dcb4', '#ff5a36'),
  isobar: piece(isobar, '#10100f', '#ece8dc', '#8fa6c4', '#5f7695', '#a68a78', '#b85a3f', '#e06a45'),
  tally: piece(tally, '#10100f', '#ece8dc', '#8fa6c4', '#8fa6c4', '#ff7a4a', '#ff7a4a'),
  field_note: piece(fieldNote, '#10100f', '#ece8dc', '#d8b265', '#a9b8cf', '#d8b265', '#df7a74', '#9fb3d1', '#e8794f', '#8cc2ba', '#8cc2ba'),
  thread: piece(thread, '#10100f', '#ece8dc', '#8fa6c4', '#cda544', '#e0bb58'),
  unravel: piece(unravel, '#10100f', '#ece8dc', '#7f8fc9', '#c9a94f', '#d8b650'),
  listening_score: piece(listeningScore, '#10100f', '#ece8dc', '#b87aa8', '#d9a441', '#ff5a36'),
  arcs: piece(arcs, '#10100f', '#ece8dc', '#ff5a36', '#ff5a36'),
  ledger: piece(ledger, '#10100f', '#ece8dc', '#2d62ad', '#78b4cd', '#5a9f88', '#e0a343', '#dc6a52', '#9789b5'),
  monotype: piece(monotype, '#10100f', '#ece8dc', '#ff5a36', '#ff5a36'),
  keys: piece(keys, '#10100f', '#ece8dc', '#8796dc', '#ff5a36')
}
