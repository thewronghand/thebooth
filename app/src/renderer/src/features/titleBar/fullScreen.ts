import { bridge } from '@/lib/bridge'

export function watchFullScreen(root: Pick<HTMLElement, 'toggleAttribute'> = document.documentElement): () => void {
  return bridge().onFullScreen((on) => { root.toggleAttribute('data-full-screen', on) })
}
