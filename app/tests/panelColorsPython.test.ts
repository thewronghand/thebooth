import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { THEME_COLORS, tinted } from '@/features/editor/live/art/artPainter'
import { CRAFTS, EDGE, PANEL, RPG, TERMINAL } from '@/features/editor/live/palette'
import { drawsDots } from '@/features/editor/visualizer'
import { SUBTITLE_COLORS } from '@/phone/subtitleColors'

const STYLES = { dots: TERMINAL, rpg: RPG, ...CRAFTS }

it('파이썬이 칠하는 바탕 색은 앱의 판 색과 같다', () => {
  const source = readFileSync('../src/thebooth/visualizer/payload.py', 'utf8')
  const rows = [...source.matchAll(/"(\w+)": \{"dark": "(#\w{6})", "light": "(#\w{6})"\}/g)]
  const python = Object.fromEntries(rows.map(([, style, dark, light]) => [style, { dark, light }]))
  expect(python).toEqual({ smooth: PANEL, ...Object.fromEntries(Object.entries(STYLES).map(([style, { dark, light }]) => [style, { dark: dark[PANEL.dark], light: light[PANEL.light] }])) })
})

it('파이썬 시험이 대비를 재는 트래커 색은, 배경에 색이 없을 때 사진 위에 그리는 색과 같다', () => {
  const source = readFileSync('../tests/test_tracker_backdrop.py', 'utf8')
  const rows = [...source.matchAll(/"(\w+)": \{"dark": \("(#\w{6})", "(#\w{6})"\), "light": \("(#\w{6})", "(#\w{6})"\)\}/g)]
  const over = Object.entries(THEME_COLORS).map(([style, { dark, light }]) => [style, ...[dark, light].flatMap((colors) => { const { ground, ink } = tinted(colors, { veil: 0.5 }); return [ground, ink] })])
  expect(rows.map(([, ...row]) => row)).toEqual(over)
})

it('도트가 기본인 테마는 파이썬과 앱이 같다', () => {
  const [, names] = /_DOTTED[^=]*= frozenset\(([^)]*)\)/.exec(readFileSync('../src/thebooth/visualizer/common.py', 'utf8')) ?? []
  const dotted = (['smooth', ...Object.keys(STYLES)] as ('smooth' | keyof typeof STYLES)[]).filter((style) => drawsDots(style))
  expect([...names.matchAll(/"(\w+)"/g)].map(([, name]) => name).sort()).toEqual(dotted.sort())
})

it('가사 칸의 테두리 색은 비주얼라이저 칸의 테두리와 같다', () => {
  const source = readFileSync('../src/thebooth/subtitles/colors.py', 'utf8')
  expect(source).toContain(`_FRAME: Paints = {"dark": ("${EDGE.dark[0]}", 0xB0), "light": ("${EDGE.light[0]}", 0x40)}`)
  expect([EDGE.dark[1], EDGE.light[1]]).toEqual([0xB0, 0x40])
  for (const theme of Object.keys(STYLES) as (keyof typeof STYLES)[]) for (const tone of ['dark', 'light'] as const) expect(SUBTITLE_COLORS[theme].text[EDGE[tone][0]]).toBe(STYLES[theme][tone][EDGE[tone][0]])
})
