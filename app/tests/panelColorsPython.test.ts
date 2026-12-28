import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { PANEL, RPG, TERMINAL } from '@/features/editor/live/palette'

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
