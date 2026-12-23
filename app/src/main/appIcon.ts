import type { NativeImage } from 'electron'
import { DOT_ICON_CELLS, dotIconColor, type AppIconTheme, type DotIconTheme } from '@shared/dotIcon'
import defaultIcon from '../../build/icon.png?inline'

const SIZE = 1024
const CELL = 48
const MARGIN = (SIZE - DOT_ICON_CELLS * CELL) / 2

interface IconTarget { setIcon(image: NativeImage): void }

interface AppIconOptions {
  platform: NodeJS.Platform
  packaged: boolean
  images: Pick<typeof Electron.nativeImage, 'createEmpty' | 'createFromBitmap' | 'createFromDataURL'>
  dock(): IconTarget | undefined
  window(): IconTarget | undefined
}

export function dotIconBitmap(theme: DotIconTheme): Buffer {
  const pixels = Buffer.alloc(SIZE * SIZE * 4)
  const dot = Buffer.alloc(CELL * 4)
  for (let row = 0; row < DOT_ICON_CELLS; row++) for (let column = 0; column < DOT_ICON_CELLS; column++) {
    const color = dotIconColor(theme, column, row)
    if (!color) continue
    // 외부 제약: nativeImage.createFromBitmap은 macOS·Windows에서 BGRA 순서로 읽는다.
    dot.fill(Buffer.from([parseInt(color.slice(5, 7), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(1, 3), 16), 255]))
    for (let line = 0; line < CELL; line++) dot.copy(pixels, ((MARGIN + row * CELL + line) * SIZE + MARGIN + column * CELL) * 4)
  }
  return pixels
}

export class AppIcon {
  private shown: AppIconTheme = 'default'

  constructor(private readonly options: AppIconOptions) {}

  choose(theme: AppIconTheme): void {
    if (theme === this.shown) return
    const target = this.options.platform === 'darwin' ? this.options.dock() : this.options.window()
    if (!target) return
    target.setIcon(this.image(theme))
    this.shown = theme
  }

  private image(theme: AppIconTheme): NativeImage {
    const { images, packaged, platform } = this.options
    if (theme !== 'default') return images.createFromBitmap(dotIconBitmap(theme), { width: SIZE, height: SIZE })
    // 외부 제약: macOS는 Dock에 빈 그림을 주면 앱 묶음의 아이콘으로 돌아가고, 개발 실행의 묶음 아이콘은 Electron 것이다.
    return packaged && platform === 'darwin' ? images.createEmpty() : images.createFromDataURL(defaultIcon)
  }
}
