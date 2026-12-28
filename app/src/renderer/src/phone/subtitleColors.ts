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
