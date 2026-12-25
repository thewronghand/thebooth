let titleBar: HTMLElement | null = null

export function attachTitleBar(node: HTMLElement): () => void {
  titleBar = node
  return () => { if (titleBar === node) titleBar = null }
}

export function titleBarHeight(): number {
  return titleBar?.getBoundingClientRect().height ?? 0
}

export function viewHeight(): number {
  return window.innerHeight - titleBarHeight()
}

export function watchViewHeight(update: () => void): () => void {
  const observer = titleBar ? new ResizeObserver(update) : null
  if (titleBar) observer?.observe(titleBar)
  window.addEventListener('resize', update)
  return () => {
    observer?.disconnect()
    window.removeEventListener('resize', update)
  }
}
