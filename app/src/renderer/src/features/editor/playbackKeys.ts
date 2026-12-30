import { useRef } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'

export type PlaybackKey = 'toggle' | 'back' | 'forward'
export const SEEK_STEP = 5
export const PLAYBACK_KEYS_HINT = `Space 재생·일시 정지 · ←/→ ${SEEK_STEP}초 이동`

type KeyInput = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'defaultPrevented' | 'isComposing' | 'target'>
interface KeyTarget { tagName?: string; type?: string; isContentEditable?: boolean; closest?: (selector: string) => unknown }

const CHOICE_ROLES = ['checkbox', 'combobox', 'listbox', 'menu', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio', 'searchbox', 'spinbutton', 'switch', 'textbox']
const ARROW_ROLES = [...CHOICE_ROLES, 'grid', 'menubar', 'radiogroup', 'scrollbar', 'separator', 'slider', 'tab', 'tablist', 'tree', 'treeitem']
const DIALOG = '[role="dialog"]:not(:has([data-playback-keys])), [role="alertdialog"], [aria-modal="true"]:not(:has([data-playback-keys]))'
const blockers = (roles: string[]) => [DIALOG, ...roles.map((role) => `[role="${role}"]`)].join(', ')
const SPACE_BLOCKERS = blockers(CHOICE_ROLES)
const ARROW_BLOCKERS = blockers(ARROW_ROLES)

export function playbackKey(event: KeyInput): PlaybackKey | null {
  if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null
  const space = event.key === ' '
  if (!space && event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return null
  const target = event.target as KeyTarget | null
  if (target) {
    if (target.isContentEditable === true || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return null
    if (target.tagName === 'INPUT' && !(space && target.type === 'range')) return null
    if (typeof target.closest === 'function' && target.closest(space ? SPACE_BLOCKERS : ARROW_BLOCKERS)) return null
  }
  return space ? 'toggle' : event.key === 'ArrowLeft' ? 'back' : 'forward'
}

export interface PlaybackHandlers {
  playable: boolean
  duration: number
  now: () => number
  toggle: () => void
  beginSeek: () => void
  moveSeek: (time: number) => void
  endSeek: (time: number) => void
}

export function usePlaybackKeys(enabled: boolean, latest: { readonly current: { playback: PlaybackHandlers } }): void {
  const held = useRef<number | null>(null)
  useAbortableEffect((signal) => {
    if (!enabled) return
    const release = () => {
      const time = held.current
      if (time === null) return
      held.current = null
      latest.current.playback.endSeek(time)
    }
    const keydown = (event: KeyboardEvent) => {
      const action = playbackKey(event)
      if (!action) return
      event.preventDefault()
      const current = latest.current.playback
      if (action === 'toggle') {
        if (!event.repeat && held.current === null && current.playable) current.toggle()
        return
      }
      if (current.duration <= 0) return
      let base = held.current
      if (base === null) { base = current.now(); current.beginSeek() }
      const time = Math.max(0, Math.min(current.duration, base + (action === 'back' ? -SEEK_STEP : SEEK_STEP)))
      held.current = time
      current.moveSeek(time)
    }
    const keyup = (event: KeyboardEvent) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') release() }
    window.addEventListener('keydown', keydown)
    window.addEventListener('keyup', keyup)
    window.addEventListener('blur', release)
    signal.addEventListener('abort', () => {
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('keyup', keyup)
      window.removeEventListener('blur', release)
      release()
    })
  }, [enabled, latest])
}
