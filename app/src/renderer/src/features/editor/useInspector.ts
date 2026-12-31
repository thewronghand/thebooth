import { useCallback, useRef, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { cycleTab, inListbox, inMenu } from './editorKeys'

export type InspectorTab = 'block' | 'lyrics' | 'screen'

export function useInspector(drawerMode: boolean, focusLyricsToken: number | undefined) {
  const [tab, setTab] = useState<InspectorTab>('block')
  const [seenFocusLyrics, setSeenFocusLyrics] = useState(0)
  const [drawer, setDrawer] = useState(false)
  const drawerRef = useRef<HTMLElement>(null)
  const settingsButtonRef = useRef<HTMLButtonElement>(null)
  function show(next: InspectorTab, open = true): void { setTab(next); if (drawerMode && open) setDrawer(true) }
  if (focusLyricsToken && focusLyricsToken !== seenFocusLyrics) {
    setSeenFocusLyrics(focusLyricsToken)
    show('lyrics')
  }
  const closeDrawer = useCallback(() => { setDrawer(false); settingsButtonRef.current?.focus() }, [])
  return { tab, setTab, show, drawerMode, drawer, drawerRef, settingsButtonRef, closeDrawer, toggleDrawer: () => { if (drawer) closeDrawer(); else setDrawer(true) } }
}

export type Inspector = ReturnType<typeof useInspector>

interface DrawerKeys { modalOpen: boolean; asking: () => boolean }

export function useDrawerKeys({ drawerMode, drawer, drawerRef, closeDrawer }: Inspector, practicing: boolean, latest: { readonly current: DrawerKeys }): void {
  useAbortableEffect((signal) => {
    if (!drawerMode || !drawer || practicing) return
    drawerRef.current?.focus()
    const escape = (event: KeyboardEvent) => {
      if (latest.current.modalOpen || latest.current.asking() || inListbox(event.target) || inMenu(event.target)) return
      if (event.key === 'Escape') { closeDrawer(); return }
      if (event.key === 'Tab' && drawerRef.current) cycleTab(event, drawerRef.current)
    }
    document.addEventListener('keydown', escape)
    signal.addEventListener('abort', () => document.removeEventListener('keydown', escape))
  }, [drawerMode, drawer, practicing, latest, drawerRef, closeDrawer])
}
