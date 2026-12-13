export type Tone = 'dark' | 'light'
export type Paint = readonly [color: string, transparency: number]
export type Paints = Readonly<Record<Tone, Paint>>

export const PANEL: Readonly<Record<Tone, string>> = { dark: '#0B0F18', light: '#E9ECF2' }
export const EDGE: Paints = { dark: ['#8EA0C4', 0xB0], light: ['#8791A6', 0x40] }
export const GRID: Paints = { dark: ['#B8C6E6', 0xE8], light: ['#8791A6', 0xC8] }
export const LABEL: Paints = { dark: ['#A9B7D6', 0x40], light: ['#59627A', 0x30] }
export const UPCOMING: Paints = { dark: ['#8FA6DA', 0x80], light: ['#4C63C4', 0x80] }
export const SUNG: Paints = { dark: ['#6F97FF', 0x10], light: ['#2F49D1', 0x00] }
export const NOW: Paints = { dark: ['#DCE7FF', 0x00], light: ['#2F49D1', 0x00] }
export const INK: Paints = { dark: ['#F2F6FF', 0x00], light: ['#20242E', 0x00] }
export const HALO: Paints = { dark: [PANEL.dark, 0x50], light: [PANEL.light, 0x50] }

export function faded(paints: Paints, transparency: number): Paints {
  return { dark: [paints.dark[0], transparency], light: [paints.light[0], transparency] }
}
