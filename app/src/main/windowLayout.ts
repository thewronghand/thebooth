import { isFittedLayout, WINDOW_LAYOUTS, type FittedLayout, type WindowLayout } from '@shared/ipc'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

type ShownLayout = Exclude<WindowLayout, 'splash'>

interface LayoutSpec {
  width: number
  height: number
  minWidth: number
  minHeight: number
  resizable: boolean
}

export const LAYOUT_SPECS: Record<ShownLayout, LayoutSpec> = {
  setup: { width: 460, height: 560, minWidth: 460, minHeight: 200, resizable: false },
  folders: { width: 460, height: 420, minWidth: 460, minHeight: 200, resizable: false },
  start: { width: 880, height: 580, minWidth: 720, minHeight: 480, resizable: true },
  editor: { width: 1280, height: 820, minWidth: 720, minHeight: 560, resizable: true }
}

export const SPLASH_SIZE = { width: 660, height: 460 }
export const FITTED_MAX_HEIGHT = 760
// 외부 제약: Windows 배율(125%·150%)에서는 DIP와 물리 픽셀 사이 반올림으로 내용 영역이 1px 미만 작아져 스크롤바가 생길 수 있다.
export const ROUNDING_SLACK = 1

export function isWindowLayout(value: unknown): value is WindowLayout {
  return (WINDOW_LAYOUTS as readonly unknown[]).includes(value)
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max))
}

export function centeredBounds(size: { width: number; height: number }, workArea: Rect, anchor?: Rect): Rect {
  const width = Math.min(size.width, workArea.width)
  const height = Math.min(size.height, workArea.height)
  const centerX = anchor ? anchor.x + anchor.width / 2 : workArea.x + workArea.width / 2
  const centerY = anchor ? anchor.y + anchor.height / 2 : workArea.y + workArea.height / 2
  return {
    x: clamp(Math.round(centerX - width / 2), workArea.x, workArea.x + workArea.width - width),
    y: clamp(Math.round(centerY - height / 2), workArea.y, workArea.y + workArea.height - height),
    width,
    height
  }
}

export function fitsIn(bounds: Rect, workArea: Rect): boolean {
  return bounds.x >= workArea.x && bounds.y >= workArea.y &&
    bounds.x + bounds.width <= workArea.x + workArea.width && bounds.y + bounds.height <= workArea.y + workArea.height
}

export interface LayoutTarget {
  getBounds(): Rect
  getContentBounds(): Rect
  getNormalBounds(): Rect
  isVisible(): boolean
  isMaximized(): boolean
  isFullScreen(): boolean
  maximize(): void
  unmaximize(): void
  setFullScreen(flag: boolean): void
  once(event: 'leave-full-screen', listener: () => void): unknown
  setMinimumSize(width: number, height: number): void
  setResizable(resizable: boolean): void
  setMaximizable(maximizable: boolean): void
  setFullScreenable(fullscreenable: boolean): void
  setBounds(bounds: Rect, animate?: boolean): void
  show(): void
}

export class WindowLayoutController {
  private current: ShownLayout | null = null
  private editorBounds: { bounds: Rect; maximized: boolean } | null = null
  private waitingFullScreen: WindowLayout | null = null
  private readonly contentHeights: Partial<Record<FittedLayout, number>> = {}

  constructor(
    private readonly target: LayoutTarget,
    private readonly workAreaOf: (bounds: Rect) => Rect,
    private readonly onShown: () => void
  ) {}

  layout(): ShownLayout | null {
    return this.current
  }

  apply(layout: WindowLayout): void {
    if (layout === 'splash') return
    if (this.waitingFullScreen !== null) { this.waitingFullScreen = layout; return }
    if (layout === this.current) return
    if (this.target.isFullScreen()) {
      this.waitingFullScreen = layout
      this.target.once('leave-full-screen', () => {
        const next = this.waitingFullScreen
        this.waitingFullScreen = null
        if (next !== null) this.apply(next)
      })
      this.target.setFullScreen(false)
      return
    }
    if (this.current === 'editor') {
      this.editorBounds = { bounds: this.target.getNormalBounds(), maximized: this.target.isMaximized() }
    }
    if (this.target.isMaximized()) this.target.unmaximize()
    const spec = LAYOUT_SPECS[layout]
    const visible = this.target.isVisible()
    this.target.setResizable(spec.resizable)
    this.target.setMaximizable(spec.resizable)
    this.target.setFullScreenable(spec.resizable)
    const anchor = this.target.getBounds()
    const workArea = this.workAreaOf(anchor)
    const saved = layout === 'editor' ? this.editorBounds : null
    const size = { width: spec.width, height: this.heightFor(layout, workArea) }
    const bounds = saved && fitsIn(saved.bounds, workArea) ? saved.bounds : centeredBounds(size, workArea, visible ? anchor : undefined)
    this.target.setMinimumSize(Math.min(spec.minWidth, workArea.width), Math.min(spec.minHeight, workArea.height))
    this.target.setBounds(bounds, visible)
    if (saved?.maximized) this.target.maximize()
    this.current = layout
    if (!visible) this.reveal()
  }

  fit(layout: FittedLayout, contentHeight: number): void {
    this.contentHeights[layout] = contentHeight
    if (layout !== this.current) return
    const bounds = this.target.getBounds()
    const workArea = this.workAreaOf(bounds)
    const height = this.heightFor(layout, workArea)
    if (height === bounds.height) return
    const y = clamp(bounds.y, workArea.y, workArea.y + workArea.height - height)
    this.target.setBounds({ ...bounds, y, height }, this.target.isVisible())
  }

  private heightFor(layout: ShownLayout, workArea: Rect): number {
    const spec = LAYOUT_SPECS[layout]
    const content = isFittedLayout(layout) ? this.contentHeights[layout] : undefined
    if (content === undefined) return spec.height
    const frame = this.target.getBounds().height - this.target.getContentBounds().height
    return clamp(Math.ceil(content) + ROUNDING_SLACK + frame, spec.minHeight, Math.min(FITTED_MAX_HEIGHT, workArea.height))
  }

  reveal(): void {
    if (!this.target.isVisible()) this.target.show()
    this.onShown()
  }
}
