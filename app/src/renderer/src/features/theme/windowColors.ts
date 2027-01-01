import { bridge } from '@/lib/bridge'
import { reportFailure } from '@shared/reportFailure'

export function hexColor(rgb: Iterable<number>): string {
  return `#${[...rgb].slice(0, 3).map((part) => part.toString(16).padStart(2, '0')).join('')}`
}

function paintedColor(context: CanvasRenderingContext2D, color: string): string {
  context.fillStyle = color
  context.fillRect(0, 0, 1, 1)
  return hexColor(context.getImageData(0, 0, 1, 1).data)
}

export function syncWindowColors(): void {
  const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
  if (!context) return
  const style = getComputedStyle(document.documentElement)
  const color = (name: string) => paintedColor(context, style.getPropertyValue(name).trim())
  bridge().setWindowColors({ surface: color('--color-surface'), titleBar: color('--color-titlebar'), titleBarText: color('--color-titlebar-text') })
    .catch((error: unknown) => reportFailure('[app] 창 색을 바꾸지 못했습니다.', error))
}
