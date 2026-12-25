import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { AppIcon as AppIconSwitch, dotIconBitmap } from '@main/appIcon'
import { AppIcon } from '@/components/AppIcon'
import { dotIconColor } from '@shared/dotIcon'

function setup(platform: NodeJS.Platform, packaged = true) {
  const dock = { setIcon: vi.fn() }
  const window = { setIcon: vi.fn() }
  const images = { createEmpty: vi.fn(() => 'empty'), createFromBitmap: vi.fn((pixels: Buffer) => pixels), createFromDataURL: vi.fn((url: string) => url) }
  const icon = new AppIconSwitch({ platform, packaged, images: images as never, dock: () => dock, window: () => window })
  return { icon, dock, window }
}

describe('도트 앱 아이콘', () => {
  it('어둡게는 검은 바탕에 호박색 테두리와 마이크, 밝게는 호박색 바탕에 검은 마이크다', () => {
    expect([dotIconColor('terminal-dark', 0, 10), dotIconColor('terminal-dark', 2, 10), dotIconColor('terminal-dark', 9, 3)]).toEqual(['#ffb000', '#16120a', '#ffb000'])
    expect([dotIconColor('terminal-light', 0, 10), dotIconColor('terminal-light', 2, 10), dotIconColor('terminal-light', 9, 3)]).toEqual(['#ffb000', '#ffb000', '#16120a'])
    expect([dotIconColor('terminal-dark', 0, 0), dotIconColor('terminal-dark', 20, 10), dotIconColor('terminal-dark', -1, 10)]).toEqual([null, null, null])
  })

  it('RPG는 어둡게 남색 바탕에 노란 테두리와 흰 마이크, 밝게 흰 바탕에 남색 테두리와 마이크다', () => {
    expect([dotIconColor('rpg-dark', 0, 10), dotIconColor('rpg-dark', 2, 10), dotIconColor('rpg-dark', 9, 3)]).toEqual(['#ffd93b', '#1d2b7d', '#ffffff'])
    expect([dotIconColor('rpg-light', 0, 10), dotIconColor('rpg-light', 2, 10), dotIconColor('rpg-light', 9, 3)]).toEqual(['#26348c', '#ffffff', '#26348c'])
  })

  it('비트맵은 가장자리를 비우고 BGRA로 칠한다', () => {
    const pixels = dotIconBitmap('terminal-dark')
    const at = (x: number, y: number) => [...pixels.subarray((y * 1024 + x) * 4, (y * 1024 + x) * 4 + 4)]
    expect(pixels).toHaveLength(1024 * 1024 * 4)
    expect(at(31, 512)).toEqual([0, 0, 0, 0])
    expect(at(32, 512)).toEqual([0x00, 0xb0, 0xff, 255])
    expect(at(32 + 48 * 2, 512)).toEqual([0x0a, 0x12, 0x16, 255])
  })

  it('맥은 Dock, 윈도우는 창 아이콘을 테마에 맞추고, 같은 테마면 다시 바꾸지 않는다', () => {
    for (const platform of ['darwin', 'win32'] as const) {
      const { icon, dock, window } = setup(platform)
      const [used, other] = platform === 'darwin' ? [dock, window] : [window, dock]
      icon.choose('default')
      expect(used.setIcon).not.toHaveBeenCalled()
      icon.choose('terminal-dark'); icon.choose('terminal-dark'); icon.choose('terminal-light')
      expect(used.setIcon).toHaveBeenCalledTimes(2)
      expect(used.setIcon.mock.calls[0][0]).toEqual(dotIconBitmap('terminal-dark'))
      expect(other.setIcon).not.toHaveBeenCalled()
    }
  })

  it.each([['darwin', true, /^empty$/], ['darwin', false, /^data:image\/png/], ['win32', true, /^data:image\/png/]] as const)('%s(패키지 %s)에서 기본 테마로 돌아오면 원래 아이콘으로 되돌린다', (platform, packaged, expected) => {
    const { icon, dock, window } = setup(platform, packaged)
    icon.choose('terminal-dark'); icon.choose('default')
    expect((platform === 'darwin' ? dock : window).setIcon.mock.lastCall?.[0]).toMatch(expected)
  })

  it('앱 안 로고는 다섯 그림을 함께 두고, 지금 테마의 그림만 보인다', () => {
    const html = renderToStaticMarkup(<AppIcon />)
    expect(html.match(/data-app-icon="[^"]+"/g)).toEqual(['data-app-icon="default"', 'data-app-icon="terminal-light"', 'data-app-icon="terminal-dark"', 'data-app-icon="rpg-light"', 'data-app-icon="rpg-dark"'])
    const css = readFileSync('src/renderer/src/dot-themes.css', 'utf8')
    const selectors = (display: string) => new RegExp(`((?:[^\\n{}]*\\[data-app-icon=[^\\n{}]*\\n?)+) \\{\\n  display: ${display};`).exec(css)?.[1].split(',\n')
    expect(selectors('none')).toEqual(["[data-app-icon]:not([data-app-icon='default'])", ":root:is([data-theme='terminal'], [data-theme='rpg']) [data-app-icon='default']"])
    expect(selectors('inline')).toEqual([":root[data-theme='terminal']:not(.dark) [data-app-icon='terminal-light']", ":root[data-theme='terminal'].dark [data-app-icon='terminal-dark']", ":root[data-theme='rpg']:not(.dark) [data-app-icon='rpg-light']", ":root[data-theme='rpg'].dark [data-app-icon='rpg-dark']"])
  })

  it('PC 앱은 켤 때 저장된 테마의 아이콘으로 맞춘다', () => {
    const main = readFileSync('src/renderer/src/main.tsx', 'utf8')
    expect(main).toMatch(/const look = readLook\(\)\napplyLook\(look\)\nsyncAppIcon\(look\)/)
  })
})
