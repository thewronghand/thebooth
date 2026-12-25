import { useState } from 'react'
import { errorMessage, type Api, type ScreenSettingsPatch, type Song } from '@/lib/api'
import { bridge } from '@/lib/bridge'
import { initialMonitorSettings, screenPatch } from './monitorSettings'
import { useNotifiedState } from './useNotifiedState'
import type { SettingWrites } from './useSettingWrites'

interface Options { busy: boolean; writes: SettingWrites; notifyUnsaved: () => void; onSaved: (song: Song) => void }

export function useScreenSettings(api: Api, song: Song, { busy, writes, notifyUnsaved, onSaved }: Options) {
  const [screen, setScreen, screenNow] = useNotifiedState(() => initialMonitorSettings(song), notifyUnsaved)
  const [draft, setDraft, draftNow] = useNotifiedState(() => initialMonitorSettings(song), notifyUnsaved)
  const [opacityDraft, setOpacityDraft, opacityDraftNow] = useNotifiedState(() => String(initialMonitorSettings(song).boxOpacity), notifyUnsaved)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [applying, setApplying] = useState(false)
  const [backgroundRevision, setBackgroundRevision] = useState(0)
  const opacityTyping = opacityDraft !== String(draft.boxOpacity)
  function unapplied(): boolean {
    return Object.keys(screenPatch(screenNow.current, draftNow.current)).length > 0
  }
  function edit(patch: Partial<typeof screen>): void {
    setDraft((current) => ({ ...current, ...patch }))
  }
  function apply(): void {
    const next = draftNow.current
    const patch: ScreenSettingsPatch = screenPatch(screenNow.current, next)
    if (Object.keys(patch).length === 0 || busy || !writes.begin()) return
    setPending(true); setApplying(true); setError(null)
    void writes.track((async () => {
      try { onSaved(await api.updateSong(song.id, { export_defaults: patch })); setScreen(next); return true }
      catch (reason) { setError(errorMessage(reason, '화면 설정을 저장하지 못했습니다.')); return false }
      finally { writes.end(); setPending(false); setApplying(false) }
    })())
  }
  function revert(): void {
    setDraft(screenNow.current); setOpacityDraft(String(screenNow.current.boxOpacity)); setError(null)
  }
  async function changeBackground(remove: boolean): Promise<void> {
    if (busy || !writes.begin()) return
    setPending(true); setError(null)
    const previous = screenNow.current
    let imageSaved = false
    try {
      const path = remove ? null : await bridge().openFile({ title: '배경 이미지 선택', filters: [{ name: '이미지', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })
      if (!remove && !path) return
      const changed = remove ? await api.deleteBackground(song.id) : await api.setBackground(song.id, path!)
      imageSaved = true
      onSaved(changed); setBackgroundRevision((value) => value + 1)
      const persisted = initialMonitorSettings(changed)
      if (draftNow.current.background === 'image' && !changed.background) edit({ background: persisted.background })
      if (remove && previous.background !== 'image') { setScreen(persisted); return }
      const background = remove ? (changed.source?.video ? 'source' : 'solid') : 'image'
      const saved = await api.updateSong(song.id, { export_defaults: { background, box: previous.box } }).catch((reason: unknown) => { setScreen(persisted); throw reason })
      onSaved(saved); setScreen(initialMonitorSettings(saved)); if (!remove || draftNow.current.background === 'image') edit({ background })
    } catch (reason) { setError(imageSaved ? `${remove ? '배경 이미지는 지웠지만' : '배경 이미지는 저장했지만'} 화면 설정을 저장하지 못했습니다. ${errorMessage(reason, '')}`.trim() : errorMessage(reason, remove ? '배경 이미지를 지우지 못했습니다.' : '배경 이미지를 선택하지 못했습니다.')) }
    finally { writes.end(); setPending(false) }
  }
  function commitOpacity(value: string): void {
    const number = Number(value)
    if (value.trim() && Number.isInteger(number) && number >= 10 && number <= 100) { setOpacityDraft(String(number)); edit({ boxOpacity: number }) }
    else setOpacityDraft(String(draftNow.current.boxOpacity))
  }
  return {
    applied: screen, draft, error, pending, applying, backgroundRevision, edit, apply, revert, changeBackground, unapplied,
    changed: Object.keys(screenPatch(screen, draft)).length > 0,
    opacity: { value: opacityDraft, typing: opacityTyping, onDraft: setOpacityDraft, onCommit: commitOpacity },
    opacityTypingNow: () => opacityDraftNow.current !== String(draftNow.current.boxOpacity),
    inputValues: () => ({ 'title-card-seconds': String(draftNow.current.titleCard?.seconds ?? 5), 'countdown-gap': String(draftNow.current.countdown?.min_gap ?? 5) })
  }
}

export type ScreenSettings = ReturnType<typeof useScreenSettings>
