import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { EDGE, PANEL, RPG, TERMINAL } from '@/features/editor/live/palette'
import { SUBTITLE_COLORS } from '@/phone/subtitleColors'

it('파이썬이 칠하는 바탕 색은 앱의 판 색과 같다', () => {
  const source = readFileSync('../src/thebooth/visualizer/payload.py', 'utf8')
  const rows = [...source.matchAll(/"(smooth|dots|rpg)": \{"dark": "(#\w{6})", "light": "(#\w{6})"\}/g)]
  const python = Object.fromEntries(rows.map(([, style, dark, light]) => [style, { dark, light }]))
  expect(python).toEqual({
    smooth: PANEL,
    dots: { dark: TERMINAL.dark[PANEL.dark], light: TERMINAL.light[PANEL.light] },
    rpg: { dark: RPG.dark[PANEL.dark], light: RPG.light[PANEL.light] }
  })
})

it('가사 칸의 테두리 색은 비주얼라이저 칸의 테두리와 같다', () => {
  const source = readFileSync('../src/thebooth/subtitles/colors.py', 'utf8')
  expect(source).toContain(`_FRAME: Paints = {"dark": ("${EDGE.dark[0]}", 0xB0), "light": ("${EDGE.light[0]}", 0x40)}`)
  expect([EDGE.dark[1], EDGE.light[1]]).toEqual([0xB0, 0x40])
  for (const [theme, colors] of [['dots', TERMINAL], ['rpg', RPG]] as const) for (const tone of ['dark', 'light'] as const) expect(SUBTITLE_COLORS[theme].text[EDGE[tone][0]]).toBe(colors[tone][EDGE[tone][0]])
})
