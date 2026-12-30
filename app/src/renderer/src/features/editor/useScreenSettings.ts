import { useRef, useState } from 'react'
import { errorMessage, type Api, type LayoutChoice, type ScreenSettingsPatch, type Song } from '@/lib/api'
import { bridge } from '@/lib/bridge'
import { layoutSlots, splitSlots, type LayoutSlots } from './layoutChoice'
import { initialMonitorSettings, screenPatch, type EditorSettings } from './monitorSettings'
import { uprightSettings } from './portraitSettings'
import { useNotifiedState } from './useNotifiedState'
import type { SettingWrites } from './useSettingWrites'

interface Options { busy: boolean; writes: SettingWrites; notifyUnsaved: () => void; onSaved: (song: Song) => void }

interface Screen { settings: EditorSettings; beforeSplit: LayoutSlots | null }
interface Step extends Screen { previous: Step | null }

const differs = (before: Screen, after: Screen): boolean => Object.keys(screenPatch(before.settings, after.settings)).length > 0

const same = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other)

function withTouched(beforeSplit: LayoutSlots, settings: EditorSettings, patch: Partial<EditorSettings>): LayoutSlots {
  const touched = Object.entries(layoutSlots({ ...settings, ...patch })).filter(([slot, value]) => slot in patch && !same(value, settings[slot as keyof LayoutSlots]))
  return touched.length > 0 ? { ...beforeSplit, ...Object.fromEntries(touched), layout: settings.layout } : beforeSplit
}

function edited({ settings, beforeSplit }: Screen, patch: Partial<EditorSettings>): Screen {
  if (patch.background === 'solid' && beforeSplit && !beforeSplit.layout) return { settings: { ...settings, ...beforeSplit, ...patch }, beforeSplit: null }
  return { settings: { ...settings, ...patch }, beforeSplit: beforeSplit && withTouched(beforeSplit, settings, patch) }
}

export function useScreenSettings(api: Api, song: Song, { busy, writes, notifyUnsaved, onSaved }: Options) {
  const [step, setStep, stepNow] = useNotifiedState<Step>(() => ({ settings: initialMonitorSettings(song), beforeSplit: null, previous: null }), notifyUnsaved)
  const saved = useRef(step)
  const [openedLayout] = useState(step.settings.layout)
  const [opacityDraft, setOpacityDraft, opacityDraftNow] = useNotifiedState<string | null>(null, notifyUnsaved)
  const [error, setError] = useState<string | null>(null)
  const queued = useRef(false)
  const [saving, setSaving] = useState(false)
  const [pending, setPending] = useState(false)
  const [backgroundRevision, setBackgroundRevision] = useState(0)
  const [upright, setUpright] = useState(false)
  const { settings } = step
  const typing = (draft: string | null, { boxOpacity }: EditorSettings): boolean => draft !== null && draft !== String(boxOpacity)

  async function send(sent: Step, patch: ScreenSettingsPatch): Promise<void> {
    onSaved(await api.updateSong(song.id, { export_defaults: patch }))
    saved.current = sent
  }
  function finishSaving(): void { queued.current = false; setSaving(false); notifyUnsaved() }
  async function catchUp(): Promise<void> {
    while (differs(saved.current, stepNow.current)) await send(stepNow.current, screenPatch(saved.current.settings, stepNow.current.settings))
    finishSaving()
  }
  async function saveLatest(): Promise<boolean> {
    try {
      await catchUp()
      return true
    } catch (reason) {
      setStep(saved.current); setError(errorMessage(reason, '화면 설정을 저장하지 못했습니다.'))
      finishSaving()
      return false
    }
  }
  function show(next: Step): void {
    setStep(next); setError(null)
    if (queued.current || !differs(saved.current, next)) return
    queued.current = true; setSaving(true)
    void writes.run(saveLatest)
  }
  function change(next: Screen): void {
    const now = stepNow.current
    show({ ...next, previous: differs(now, next) ? now : now.previous })
  }
  function edit(patch: Partial<EditorSettings>): void { change(edited(stepNow.current, patch)) }
  function chooseLayout(layout: LayoutChoice | undefined): void {
    const { settings: current, beforeSplit } = stepNow.current
    if (layout === current.layout) return
    if (layout === undefined) { change({ settings: { ...current, ...beforeSplit, layout }, beforeSplit: null }); return }
    const slots = layoutSlots(current)
    change({ settings: { ...current, ...splitSlots(layout, slots, openedLayout) }, beforeSplit: current.layout ? beforeSplit : slots })
  }
  function undo(): void {
    const { previous } = stepNow.current
    if (previous) show(previous)
  }
  async function saveBackground(path: string | null): Promise<boolean> {
    let imageSaved = false
    const previous = saved.current.settings.background
    try {
      const changed = path === null ? await api.deleteBackground(song.id) : await api.setBackground(song.id, path)
      imageSaved = true
      onSaved(changed); setBackgroundRevision((value) => value + 1)
      const { background, box } = initialMonitorSettings(changed)
      saved.current = { ...saved.current, settings: { ...saved.current.settings, background, box }, previous: null }
      const now = stepNow.current
      const removed = now.settings.background === 'image' ? changed.source?.video ? 'source' : 'solid' : now.settings.background
      const next: Step = { ...edited(now, { background: path === null ? removed : 'image' }), previous: null }
      setStep(next)
      if (path !== null || previous === 'image') await send(next, { ...screenPatch(saved.current.settings, next.settings), background: next.settings.background, box: next.settings.box })
      await catchUp()
      return true
    } catch (reason) {
      if (!imageSaved) { setError(errorMessage(reason, path === null ? '배경 이미지를 지우지 못했습니다.' : '배경 이미지를 선택하지 못했습니다.')); return false }
      setStep(saved.current)
      setError(`${path === null ? '배경 이미지는 지웠지만' : '배경 이미지는 저장했지만'} 화면 설정을 저장하지 못했습니다. ${errorMessage(reason, '')}`.trim())
      return false
    } finally { notifyUnsaved() }
  }
  async function changeBackground(remove: boolean): Promise<void> {
    if (busy || pending) return
    setPending(true); setError(null)
    try {
      const path = remove ? null : await bridge().openFile({ title: '배경 이미지 선택', filters: [{ name: '이미지', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })
      if (remove || path) await writes.run(() => saveBackground(path))
    } catch (reason) { setError(errorMessage(reason, '배경 이미지를 선택하지 못했습니다.')) }
    finally { setPending(false) }
  }
  function commitOpacity(value: string): void {
    const number = Number(value)
    setOpacityDraft(null)
    if (value.trim() && Number.isInteger(number) && number >= 10 && number <= 100) edit({ boxOpacity: number })
  }
  return {
    settings, upright, setUpright,
    shown: upright ? uprightSettings(settings) : settings,
    error, pending, saving, backgroundRevision, edit, chooseLayout, undo, changeBackground,
    undoable: step.previous !== null,
    unsaved: () => differs(saved.current, stepNow.current),
    opacity: { value: opacityDraft ?? String(settings.boxOpacity), typing: typing(opacityDraft, settings), onDraft: setOpacityDraft, onCommit: commitOpacity },
    opacityTypingNow: () => typing(opacityDraftNow.current, stepNow.current.settings),
    inputValues: () => ({ 'title-card-seconds': String(stepNow.current.settings.titleCard?.seconds ?? 5), 'countdown-gap': String(stepNow.current.settings.countdown?.min_gap ?? 5) })
  }
}

export type ScreenSettings = ReturnType<typeof useScreenSettings>
