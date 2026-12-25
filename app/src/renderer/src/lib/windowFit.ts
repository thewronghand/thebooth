import { isFittedLayout, type FittedLayout, type WindowLayout } from '@shared/ipc'
import { bridge } from './bridge'
import { reportFailure } from '@shared/reportFailure'
import { titleBarHeight, watchViewHeight } from './viewHeight'

const targets = new Map<FittedLayout, HTMLElement>()

function contentHeight(node: HTMLElement): number {
  const { height } = node.getBoundingClientRect()
  return height > 0 ? Math.ceil(height + titleBarHeight()) : 0
}

function logFailure(reason: unknown): void {
  reportFailure('[window] 창 높이 맞추기 실패', reason)
}

export function observeWindowFit(layout: FittedLayout, node: HTMLElement): () => void {
  targets.set(layout, node)
  let sent: string | null = null
  const send = () => {
    const height = contentHeight(node)
    const key = `${height}@${window.devicePixelRatio}`
    if (height <= 0 || key === sent) return
    sent = key
    void bridge().fitWindow(layout, height).catch(logFailure)
  }
  const observer = new ResizeObserver(send)
  observer.observe(node)
  const stopWatching = watchViewHeight(send)
  return () => {
    observer.disconnect()
    stopWatching()
    if (targets.get(layout) === node) targets.delete(layout)
  }
}

export function fitBeforeLayout(layout: WindowLayout): Promise<void> {
  if (!isFittedLayout(layout)) return Promise.resolve()
  const node = targets.get(layout)
  const height = node ? contentHeight(node) : 0
  return height > 0 ? bridge().fitWindow(layout, height) : Promise.resolve()
}
