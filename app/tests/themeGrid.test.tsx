import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { nextIndex, ThemeGrid } from '@/features/theme/ThemeGrid'
import { THEMES, type Mode, type Theme } from '@/features/theme/theme'

const grid = (value: Theme, mode: Mode) => renderToStaticMarkup(<ThemeGrid value={value} mode={mode} onPick={() => {}} />)
const options = (html: string) => html.match(/<button[^>]*role="option"[^>]*>/g) ?? []

describe('테마 고르기 격자', () => {
  it('여덟 테마를 모두 놓고, 고른 것 하나만 표시하고 탭으로 들어가게 한다', () => {
    const html = grid('jelly', 'light')
    expect(options(html).map((option) => /aria-label="([^"]+)"/.exec(option)?.[1])).toEqual(THEMES.map(({ label }) => label))
    expect(options(html).filter((option) => option.includes('aria-selected="true"')).map((option) => /data-tile-theme="(\w+)"/.exec(option)?.[1])).toEqual(['jelly'])
    expect(options(html).filter((option) => option.includes('tabindex="0"'))).toHaveLength(1)
    expect(html.match(/class="theme-tile-mark rounded-full"/g)).toHaveLength(1)
  })

  it('썸네일은 테마마다, 밝기마다 다르고 글자가 없다', () => {
    const drawings = (['light', 'dark'] as const).flatMap((mode) => grid('default', mode).match(/<svg[^>]*aspect-square.*?<\/svg>/g) ?? [])
    expect(drawings).toHaveLength(THEMES.length * 2)
    expect(new Set(drawings).size).toBe(THEMES.length * 2)
    for (const drawing of drawings) expect(drawing).not.toContain('<text')
  })

  it('화살표는 격자대로 옮기고 끝에서 멈춘다', () => {
    const move = (key: string, index: number) => nextIndex(key, index, 8, 4)
    expect([move('ArrowRight', 0), move('ArrowLeft', 5), move('ArrowDown', 1), move('ArrowUp', 6), move('Home', 6), move('End', 1)]).toEqual([1, 4, 5, 2, 0, 7])
    expect([move('ArrowLeft', 0), move('ArrowRight', 7), move('ArrowDown', 6), move('ArrowUp', 2)]).toEqual([0, 7, 6, 2])
    expect(move('Enter', 3)).toBeNull()
  })
})
