import type { CraftStyle } from '../visualizer'

export type Tone = 'dark' | 'light'
export type Paint = readonly [color: string, transparency: number]
export type Paints = Readonly<Record<Tone, Paint>>

export const PANEL: Readonly<Record<Tone, string>> = { dark: '#0B0F18', light: '#E9ECF2' }
export const EDGE: Paints = { dark: ['#8EA0C4', 0xB0], light: ['#8791A6', 0x40] }
export const GRID: Paints = { dark: ['#B8C6E6', 0xE8], light: ['#8791A6', 0xC8] }
export const BAND: Paints = { dark: ['#B8C6E6', 0xF8], light: ['#8791A6', 0xF0] }
export const OCTAVE: Paints = { dark: ['#B8C6E6', 0xC8], light: ['#6C7690', 0x90] }
export const LABEL: Paints = { dark: ['#A9B7D6', 0x40], light: ['#59627A', 0x30] }
export const UPCOMING: Paints = { dark: ['#8FA6DA', 0x80], light: ['#4C63C4', 0x80] }
export const SUNG: Paints = { dark: ['#6F97FF', 0x10], light: ['#2F49D1', 0x00] }
export const HIGHLIGHT: Paints = { dark: ['#6F97FF', 0xD8], light: ['#2F49D1', 0xE0] }
export const HIGHLIGHT_LINE: Paints = { dark: ['#6F97FF', 0x98], light: ['#2F49D1', 0xA0] }
export const GLOW: Paints = { dark: ['#5B86FF', 0x00], light: ['#2F49D1', 0x30] }
export const NOW: Paints = { dark: ['#DCE7FF', 0x00], light: ['#2F49D1', 0x00] }
export const INK: Paints = { dark: ['#F2F6FF', 0x00], light: ['#20242E', 0x00] }
export const TEAL: Paints = { dark: ['#7FB3C8', 0x30], light: ['#3F7F97', 0x20] }
export const TEAL_FAINT: Paints = { dark: ['#7FB3C8', 0xB8], light: ['#3F7F97', 0xB0] }
export const TEAL_LINE: Paints = { dark: ['#7FB3C8', 0xB0], light: ['#3F7F97', 0xA8] }
export const MINT: Paints = { dark: ['#86B8A8', 0x30], light: ['#3E8270', 0x20] }
export const HALO: Paints = { dark: [PANEL.dark, 0x50], light: [PANEL.light, 0x50] }

export function faded(paints: Paints, transparency: number): Paints {
  return { dark: [paints.dark[0], transparency], light: [paints.light[0], transparency] }
}

export type Recolor = Readonly<Record<Tone, Readonly<Record<string, string>>>>

export const TERMINAL: Recolor = {
  dark: {
    '#0B0F18': '#0C0A07', '#8EA0C4': '#C98A1A', '#B8C6E6': '#E0A030', '#A9B7D6': '#E0B566', '#8FA6DA': '#C99A4B',
    '#6F97FF': '#FFB000', '#5B86FF': '#FFB000', '#DCE7FF': '#FFE3B0', '#F2F6FF': '#FFF0CF', '#7FB3C8': '#D99500', '#86B8A8': '#C99A4B'
  },
  light: {
    '#E9ECF2': '#F7F6F3', '#8791A6': '#A8916A', '#6C7690': '#8A6A34', '#59627A': '#6B5530', '#4C63C4': '#B37400',
    '#2F49D1': '#8F5200', '#20242E': '#1C1B19', '#3F7F97': '#9A6100', '#3E8270': '#B37400'
  }
}

export const RPG: Recolor = {
  dark: {
    '#0B0F18': '#0D1338', '#8EA0C4': '#B7C4FF', '#B8C6E6': '#B7C4FF', '#A9B7D6': '#C9D3FF', '#8FA6DA': '#8A9AF0',
    '#6F97FF': '#FFD93B', '#5B86FF': '#FFD93B', '#DCE7FF': '#FFF6CC', '#F2F6FF': '#FFFFFF', '#7FB3C8': '#8FA8FF', '#86B8A8': '#D9C8FF'
  },
  light: {
    '#E9ECF2': '#E6ECFB', '#8791A6': '#5F6BA8', '#6C7690': '#4A5699', '#59627A': '#454F85', '#4C63C4': '#5F6CB0',
    '#2F49D1': '#2F49C7', '#20242E': '#161D4A', '#3F7F97': '#A86500', '#3E8270': '#7A4FB5'
  }
}

type SevenColors = readonly [ground: string, edge: string, label: string, next: string, sung: string, ink: string, aux: string]

function recolorOf(dark: SevenColors, light: SevenColors): Recolor {
  const [ground, edge, label, next, sung, ink, aux] = dark
  const [paper, frame, note, coming, mark, body, side] = light
  return {
    dark: {
      '#0B0F18': ground, '#8EA0C4': edge, '#B8C6E6': label, '#A9B7D6': label, '#8FA6DA': next,
      '#6F97FF': sung, '#5B86FF': sung, '#DCE7FF': ink, '#F2F6FF': ink, '#7FB3C8': aux, '#86B8A8': aux
    },
    light: {
      '#E9ECF2': paper, '#8791A6': frame, '#6C7690': note, '#59627A': note, '#4C63C4': coming,
      '#2F49D1': mark, '#20242E': body, '#3F7F97': side, '#3E8270': side
    }
  }
}

export const CRAFTS: Readonly<Record<CraftStyle, Recolor>> = {
  synth: recolorOf(
    ['#120F2E', '#6A5BBD', '#BFB3E8', '#8A7BD0', '#FF7A59', '#F3EEFF', '#C98BD8'],
    ['#F8E9EF', '#A98BBD', '#5D4480', '#B99BD0', '#B01C56', '#2B1552', '#7A4FB5']
  ),
  dither: recolorOf(
    ['#19171B', '#77727C', '#B1AEB6', '#8D7BB0', '#CFC2EA', '#F5F3F8', '#A797CC'],
    ['#F1EDF8', '#A5A1A9', '#565359', '#A595C4', '#5A4480', '#29272B', '#7A64A3']
  ),
  akira: recolorOf(
    ['#1B181A', '#8D4A64', '#E0709B', '#8D4A64', '#E0709B', '#F6DFE8', '#B85C80'],
    ['#F6F0F1', '#C97A9B', '#B01E5C', '#D79AB4', '#B01E5C', '#4A0D27', '#C24A7C']
  ),
  jelly: recolorOf(
    ['#181516', '#7D6F74', '#B2AEB0', '#A8828B', '#F3B9C5', '#F6F3F4', '#D79AA8'],
    ['#FAF7F6', '#CFC4C6', '#555354', '#D9A3B0', '#8F3A50', '#292829', '#B9647A']
  ),
  riso: recolorOf(
    ['#1C1B30', '#5F769F', '#A5BBD3', '#6E8FB8', '#F29AC0', '#D3E2F0', '#82B1E6'],
    ['#E9EBEF', '#7F9CC0', '#3D5B84', '#7FA3D0', '#C93F83', '#264A78', '#3A6CB8']
  )
}
