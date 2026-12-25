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
