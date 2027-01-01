import type { VisualizerStyle } from '@/lib/api'

interface Colors { text: Readonly<Record<string, string>>; edge: Readonly<Record<string, string>> }

export const SUBTITLE_COLORS: Readonly<Record<VisualizerStyle, Colors>> = {
  smooth: { text: {}, edge: {} },
  dots: {
    text: {
      '#3D9AFF': '#FFB000', '#FFFFFF': '#FFF6E4', '#E6E6E6': '#E8E0D0', '#B4B4B4': '#BFB39A', '#000000': '#0C0A07',
      '#1D4FD8': '#8F5200', '#1F2533': '#1C1B19', '#3A4254': '#3D382F', '#5B6477': '#6B5530', '#F3F5F9': '#F7F6F3',
      '#8EA0C4': '#C98A1A', '#8791A6': '#A8916A'
    },
    edge: { '#000000': '#0C0A07', '#FFFFFF': '#F7F6F3' }
  },
  rpg: {
    text: {
      '#3D9AFF': '#FFD93B', '#FFFFFF': '#FFFFFF', '#E6E6E6': '#C9D3FF', '#B4B4B4': '#B7C4FF', '#000000': '#0D1338',
      '#1D4FD8': '#2F49C7', '#1F2533': '#161D4A', '#3A4254': '#2E3350', '#5B6477': '#454F85', '#F3F5F9': '#E6ECFB',
      '#8EA0C4': '#B7C4FF', '#8791A6': '#5F6BA8'
    },
    edge: { '#000000': '#0D1338', '#FFFFFF': '#E6ECFB' }
  },
  synth: {
    text: {
      '#3D9AFF': '#FF7A59', '#FFFFFF': '#F3EEFF', '#E6E6E6': '#D9CFF3', '#B4B4B4': '#BFB3E8', '#000000': '#120F2E',
      '#1D4FD8': '#B01C56', '#1F2533': '#2B1552', '#3A4254': '#452A6B', '#5B6477': '#5D4480', '#F3F5F9': '#F8E9EF',
      '#8EA0C4': '#6A5BBD', '#8791A6': '#A98BBD'
    },
    edge: { '#000000': '#120F2E', '#FFFFFF': '#F8E9EF' }
  },
  dither: {
    text: {
      '#3D9AFF': '#B39DE6', '#FFFFFF': '#F5F3F8', '#E6E6E6': '#D3D0D8', '#B4B4B4': '#B1AEB6', '#000000': '#19171B',
      '#1D4FD8': '#7350B8', '#1F2533': '#29272B', '#3A4254': '#403D43', '#5B6477': '#565359', '#F3F5F9': '#F1EDF8',
      '#8EA0C4': '#77727C', '#8791A6': '#A5A1A9'
    },
    edge: { '#000000': '#19171B', '#FFFFFF': '#F1EDF8' }
  },
  akira: {
    text: {
      '#3D9AFF': '#E0709B', '#FFFFFF': '#F6DFE8', '#E6E6E6': '#DDBFCB', '#B4B4B4': '#C79AAC', '#000000': '#1B181A',
      '#1D4FD8': '#B01E5C', '#1F2533': '#4A0D27', '#3A4254': '#6B2743', '#5B6477': '#86405C', '#F3F5F9': '#F6F0F1',
      '#8EA0C4': '#8D4A64', '#8791A6': '#C97A9B'
    },
    edge: { '#000000': '#1B181A', '#FFFFFF': '#F6F0F1' }
  },
  jelly: {
    text: {
      '#3D9AFF': '#F093A8', '#FFFFFF': '#F6F3F4', '#E6E6E6': '#D4D0D2', '#B4B4B4': '#B2AEB0', '#000000': '#181516',
      '#1D4FD8': '#B23A5C', '#1F2533': '#292829', '#3A4254': '#3F3D3E', '#5B6477': '#555354', '#F3F5F9': '#FAF7F6',
      '#8EA0C4': '#7D6F74', '#8791A6': '#CFC4C6'
    },
    edge: { '#000000': '#181516', '#FFFFFF': '#FAF7F6' }
  },
  riso: {
    text: {
      '#3D9AFF': '#F29AC0', '#FFFFFF': '#D3E2F0', '#E6E6E6': '#BCCEE1', '#B4B4B4': '#A5BBD3', '#000000': '#1C1B30',
      '#1D4FD8': '#B0306F', '#1F2533': '#264A78', '#3A4254': '#315180', '#5B6477': '#3D5B84', '#F3F5F9': '#E9EBEF',
      '#8EA0C4': '#5F769F', '#8791A6': '#7F9CC0'
    },
    edge: { '#000000': '#1C1B30', '#FFFFFF': '#E9EBEF' }
  }
}

// 외부 제약: ASS는 색을 파랑·초록·빨강 순서로 적고, 스타일 줄에서는 앞에 투명도 두 자리를 붙인다.
const reversed = (color: string): string => color.slice(4) + color.slice(2, 4) + color.slice(0, 2)
const swap = (color: string, colors: Readonly<Record<string, string>>): string => {
  const found = colors[`#${reversed(color)}`]
  return found ? reversed(found.slice(1)) : color
}

export function recolorSubtitles(ass: string, style: VisualizerStyle): string {
  if (style === 'smooth') return ass
  const { text, edge } = SUBTITLE_COLORS[style]
  const styleLine = (line: string): string => line.split(',')
    .map((value, index) => index >= 3 && index < 7 ? value.slice(0, 4) + swap(value.slice(4), index < 5 ? text : edge) : value).join(',')
  const tags = (block: string): string => block
    .replace(/\\([1-4])c&H([0-9A-F]{6})&/g, (_, channel: string, color: string) => `\\${channel}c&H${swap(color, Number(channel) < 3 ? text : edge)}&`)
  return ass.split('\n').map((line) => line.startsWith('Style: ') ? styleLine(line) : line.replace(/\{[^}]*\}/g, tags)).join('\n')
}
