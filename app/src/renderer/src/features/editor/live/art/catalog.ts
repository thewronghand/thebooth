import { fieldNote, isobar, tally } from './atlas'
import { census, halftone } from './charts'
import { berries, form, roots, starwords } from './future'
import { crowd, ledger, monotype } from './keys'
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
  string: piece(stringArt, '#ece7dc', '#1b1a1c', '#d9361e', '#b3203a', '#2b3a8f'),
  ridge_print: piece(ridgePrint, '#ece7dc', '#1b1a1c', '#1b1a1c', '#1b1a1c', '#e2401f'),
  spectrum_glow: piece(spectrumGlow, '#0a0a10', '#fff6e9', '#3a1d8a', '#e0457b', '#ffb14a'),
  vector: piece(stereoTrace, '#070a0c', '#f3fff8', '#1b5cff', '#3df2b0', '#d9ff6a'),
  glide: piece(glide, '#0b0a0d', '#fff4ea', '#ff3d2e', '#ff8a3c', '#ffd86b'),
  polygraph: piece(paperRoll, '#0a0b0d', '#eef0ea', '#ff5a3c', '#ffc24a', '#5fd6a2', '#5a8cff', '#d56be0'),
  radiant: piece(gel, '#08070f', '#ffffff', '#2f5bff', '#7a4dff', '#ff4f9a', '#ff9a5c', '#5ff0e0'),
  tracker: piece(tracker, '#090b0a', '#f2f4e8', '#ff4a2b', '#ffc93c', '#7de38c', '#6cc6ff'),
  plexus: piece(plexus, '#08080d', '#fff7ef', '#ff3f2e', '#ff7a59', '#b98cff', '#5fb8ff'),
  trace: piece(trace, '#0a0a0b', '#fbf5e8', '#ff5533', '#f0c9a0', '#dfe9f2', '#8fb6ff'),
  score: piece(rhythmScore, '#0a0a0b', '#f4efe3', '#ff4b2b', '#ffd27a', '#8bd0c8'),
  flow: piece(flow, '#07090c', '#f4f8ff', '#ff7a45', '#f2d6a2', '#7fd3cf', '#4a74ff'),
  starwords: piece(starwords, '#14060f', '#fff0d2', '#f7b9d8', '#e8468f', '#c01a63', '#ff7a35', '#ffc58a'),
  berries: piece(berries, '#0b0a14', '#e9e4ff', '#140a3a', '#2c2391', '#4f4cc9', '#8f8bf0', '#c9c4ff'),
  roots: piece(roots, '#07100d', '#f0fff4', '#1f8f5c', '#58e08f', '#54c8ff', '#ffb35c', '#ff7b5a'),
  form: piece(form, '#0d0810', '#fff0f6', '#4b1f8c', '#a53ab8', '#ff5c93', '#ffb08a'),
  constellation: piece(starChart, '#06070c', '#f7f2e4', '#ffd27a', '#ff9d5c', '#c7b0ff', '#8cc8ff'),
  scatter: piece(scatter, '#0a090d', '#ffffff', '#8b7bff', '#ff6a4d', '#ffd84d', '#7fe0c0', '#ff8ac2'),
  tumbler: piece(tumbler, '#0b0d10', '#f6fbff', '#21405e', '#3f7fae', '#a7dcf5'),
  halftone: piece(halftone, '#0c0a0a', '#fff4e6', '#6d1f1a', '#ff4a2b', '#ffc79a', '#fff4e6'),
  census: piece(census, '#080c0a', '#f2ffe9', '#0f3d2c', '#2c9464', '#a6f0b4', '#ff8a4a'),
  isobar: piece(isobar, '#0a0b0e', '#f3efe6', '#7fb2ff', '#4f78c8', '#d8b9a0', '#e2603d', '#ff8b5c'),
  tally: piece(tally, '#0a0b0d', '#f4f1ea', '#7ba6e8', '#a9c6f2', '#f2a07b', '#ff6a3a'),
  field_note: piece(fieldNote, '#0a0a0b', '#f7f3e8', '#f2c14e', '#f28a5c', '#f27a9a', '#8fb1ea', '#7fd8c8'),
  thread: piece(thread, '#090806', '#fff6e0', '#ff7a4a', '#f0b429', '#ffdc5e', '#9fc2ff'),
  unravel: piece(unravel, '#080808', '#fffaf0', '#5f7cff', '#9aa6ff', '#e8c766', '#ffd23c'),
  listening_score: piece(listeningScore, '#0a0908', '#f6f0e0', '#e05fd0', '#b06cf0', '#f2b52c', '#ff5a36'),
  arcs: piece(arcs, '#090a0b', '#f1efe6', '#6f8cff', '#7fe0d0', '#ffd98a', '#ff6a4a'),
  ledger: piece(ledger, '#090a0d', '#f6f3ea', '#1f63e0', '#5cc3f0', '#3fbf95', '#f7ad2e', '#ff6b57', '#a58be0'),
  monotype: piece(monotype, '#0a0a0b', '#f4f0e6', '#4f6cff', '#8f7bff', '#ff4a2b'),
  crowd: piece(crowd, '#101116', '#fff8ea', '#5f7dff', '#4fc7a8', '#ffc24a', '#ff6d4d', '#e58ad0')
}
