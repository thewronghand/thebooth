import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { nextBelow, nextIndex, ThemeGrid } from '@/features/theme/ThemeGrid'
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

  it('테마마다 밝기를 따로 주면 썸네일과 이름도 그 밝기로 그린다', () => {
    const modes: Record<Theme, Mode> = { default: 'light', terminal: 'dark', rpg: 'dark', synth: 'dark', dither: 'light', akira: 'dark', jelly: 'dark', riso: 'dark' }
    const tiles = (mode: Mode | Record<Theme, Mode>) => renderToStaticMarkup(<ThemeGrid value="default" mode={mode} onPick={() => {}} />).match(/<button[^>]*role="option".*?<\/button>/g) ?? []
    const [light, dark] = [tiles('light'), tiles('dark')]
    expect(tiles(modes)).toEqual(THEMES.map(({ value }, index) => (modes[value] === 'light' ? light : dark)[index]))
  })

  it('화살표는 격자대로 옮기고 끝에서 멈춘다', () => {
    const move = (key: string, index: number) => nextIndex(key, index, 8, 4)
    expect([move('ArrowRight', 0), move('ArrowLeft', 5), move('ArrowDown', 1), move('ArrowUp', 6), move('Home', 6), move('End', 1)]).toEqual([1, 4, 5, 2, 0, 7])
    expect([move('ArrowLeft', 0), move('ArrowRight', 7), move('ArrowDown', 6), move('ArrowUp', 2)]).toEqual([0, 7, 6, 2])
    expect(move('Enter', 3)).toBeNull()
  })

  it('앱 테마를 따르는 항목은 맨 앞에 한 줄로 놓고, 고른 테마가 없으면 그것을 표시한다', () => {
    const html = (value?: Theme) => options(renderToStaticMarkup(<ThemeGrid value={value} mode="light" follow="앱 테마대로" onPick={() => {}} />))
    const names = (found: string[]) => found.map((option) => /aria-label="([^"]+)"/.exec(option)?.[1])
    expect(names(html())).toEqual(['앱 테마대로', ...THEMES.map(({ label }) => label)])
    const picked = (value?: Theme) => names(html(value).filter((option) => option.includes('aria-selected="true"') && option.includes('tabindex="0"')))
    expect([picked(), picked('riso')]).toEqual([['앱 테마대로'], ['Riso']])
  })

  it('앱 테마를 따르는 항목과 격자 사이도 화살표로 오간다', () => {
    const move = (key: string, index: number) => nextBelow(key, index, 9, 4)
    expect([move('ArrowDown', 0), move('ArrowRight', 0), move('End', 0), move('ArrowUp', 4), move('ArrowLeft', 1), move('Home', 7)]).toEqual([1, 1, 8, 0, 0, 0])
    expect([move('ArrowDown', 2), move('ArrowUp', 6), move('ArrowRight', 8), move('ArrowLeft', 5), move('Enter', 0), move('ArrowLeft', 0)]).toEqual([6, 2, 8, 4, null, 0])
  })
})
