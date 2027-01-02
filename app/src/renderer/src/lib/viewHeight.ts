let titleBar: HTMLElement | null = null
let bottomDock: HTMLElement | null = null
const watchers = new Set<() => void>()

export function attachTitleBar(node: HTMLElement): () => void {
  titleBar = node
  return () => { if (titleBar === node) titleBar = null }
}

export function attachBottomDock(node: HTMLElement): () => void {
  const publish = () => {
    document.documentElement.style.setProperty('--dock-height', `${bottomDockHeight()}px`)
    for (const update of [...watchers]) update()
  }
  bottomDock = node
  const observer = new ResizeObserver(publish)
  observer.observe(node)
  publish()
  return () => {
    observer.disconnect()
    if (bottomDock !== node) return
    bottomDock = null
    publish()
  }
}

export function titleBarHeight(): number {
  return titleBar?.getBoundingClientRect().height ?? 0
}

function bottomDockHeight(): number {
  return bottomDock?.getBoundingClientRect().height ?? 0
}

export function viewHeight(): number {
  return window.innerHeight - titleBarHeight() - bottomDockHeight()
}

export function watchViewHeight(update: () => void): () => void {
  const observer = titleBar ? new ResizeObserver(update) : null
  if (titleBar) observer?.observe(titleBar)
  window.addEventListener('resize', update)
  watchers.add(update)
  return () => {
    observer?.disconnect()
    window.removeEventListener('resize', update)
    watchers.delete(update)
  }
}
