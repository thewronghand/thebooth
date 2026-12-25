import { useCallback, useRef, useState, type RefObject } from 'react'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { errorMessage, type Api, type Gender, type Song, type Variant } from '@/lib/api'
import { timeout } from '@/lib/scheduler'
import type { TrackControls, TrackName } from './mixerEngine'

export type MixerErrorKind = 'load' | 'peak' | 'preview' | 'guide' | 'original' | 'save' | 'mixerSave' | 'playback' | 'key'
export type SetMixerError = (kind: MixerErrorKind, message: string | null) => void
type Controls = Record<TrackName, TrackControls>
type MixerPatch = { guide?: boolean; mixer_key?: Variant }
interface Props { api: Api; song: Song; visible: boolean; latest: RefObject<{ onSaved: (song: Song) => void }>; setError: SetMixerError }

function initialControls(db: number, guide: boolean): Controls {
  return {
    mr: { db: 0, enabled: true },
    vocals: { db: 0, enabled: true },
    guide: { db, enabled: guide },
    original: { db: 0, enabled: false }
  }
}

export function useMixerSettings({ api, song, visible, latest, setError }: Props) {
  const savedGuideDb = song.export_defaults?.guide_level_db ?? -6
  const savedGuide = song.export_defaults?.guide ?? false
  const savedKey = song.export_defaults?.variants?.[0]?.key ?? 0
  const savedGender = song.export_defaults?.variants?.[0]?.gender ?? null
  const [controls, setControls] = useState<Controls>(() => initialControls(savedGuideDb, savedGuide))
  const [key, setKeyState] = useState(savedKey)
  const [gender, setGenderState] = useState<Gender>(savedGender)
  const guideSaved = useRef(savedGuideDb)
  const guideDraft = useRef(savedGuideDb)
  const guidePending = useRef(0)
  const guideTimer = useRef<(() => void) | null>(null)
  const guideQueue = useRef(Promise.resolve())
  const [guideSave, setGuideSave] = useState({ dirty: false, saving: false })
  const markGuide = (patch: Partial<typeof guideSave>) => setGuideSave((old) => (patch.dirty ?? old.dirty) === old.dirty && (patch.saving ?? old.saving) === old.saving ? old : { ...old, ...patch })
  const mixerPending = useRef(0)
  const [mixerBusy, setMixerBusy] = useState(false)
  const failedMixer = useRef<MixerPatch | null>(null)

  const [wasVisible, setWasVisible] = useState(visible)
  if (visible !== wasVisible) {
    setWasVisible(visible)
    if (!visible) { setControls(initialControls(controls.guide.db, savedGuide)); setError('mixerSave', null) }
  }
  useApplyEffect(() => { if (!visible) failedMixer.current = null }, [visible])
  const [seenGuideDb, setSeenGuideDb] = useState({ songId: song.id, db: savedGuideDb })
  const [adoptedGuideDb, setAdoptedGuideDb] = useState<{ db: number } | null>(null)
  if (seenGuideDb.songId !== song.id || seenGuideDb.db !== savedGuideDb) {
    setSeenGuideDb({ songId: song.id, db: savedGuideDb })
    if (!guideSave.dirty) {
      setAdoptedGuideDb({ db: savedGuideDb })
      setControls((old) => old.guide.db === savedGuideDb ? old : { ...old, guide: { ...old.guide, db: savedGuideDb } })
    }
  }
  const appliedGuideDb = useRef<{ db: number } | null>(null)
  function takeAdoptedGuideDb(): void {
    if (!adoptedGuideDb || appliedGuideDb.current === adoptedGuideDb) return
    appliedGuideDb.current = adoptedGuideDb
    guideSaved.current = adoptedGuideDb.db
    guideDraft.current = adoptedGuideDb.db
  }
  const [seenMixer, setSeenMixer] = useState({ songId: song.id, savedGuide, savedKey, savedGender })
  if (seenMixer.songId !== song.id || seenMixer.savedGuide !== savedGuide || seenMixer.savedKey !== savedKey || seenMixer.savedGender !== savedGender) {
    setSeenMixer({ songId: song.id, savedGuide, savedKey, savedGender })
    if (!mixerBusy) {
      setControls((old) => old.guide.enabled === savedGuide ? old : { ...old, guide: { ...old.guide, enabled: savedGuide } })
      setKeyState(savedKey); setGenderState(savedGender)
    }
  }

  function save(patch: MixerPatch): void {
    mixerPending.current += 1; setMixerBusy(true)
    markGuide({ saving: true })
    guideQueue.current = guideQueue.current.then(async () => {
      try {
        const updated = await api.updateSong(song.id, { ...(patch.guide === undefined ? {} : { export_defaults: { guide: patch.guide } }), ...(patch.mixer_key ? { mixer_key: patch.mixer_key } : {}) })
        const left = { ...failedMixer.current }
        for (const name of Object.keys(patch) as (keyof MixerPatch)[]) delete left[name]
        failedMixer.current = Object.keys(left).length ? left : null
        if (!failedMixer.current) setError('mixerSave', null)
        if (mixerPending.current === 1) latest.current.onSaved(updated)
      } catch (reason) {
        failedMixer.current = { ...failedMixer.current, ...patch }
        setError('mixerSave', errorMessage(reason, '가이드 켜기·키를 저장하지 못했습니다.'))
      } finally {
        mixerPending.current -= 1
        if (!mixerPending.current) setMixerBusy(false)
        if (!mixerPending.current && !guidePending.current) setGuideSave((old) => !old.dirty && old.saving ? { ...old, saving: false } : old)
      }
    })
  }
  function retrySave(): void { if (failedMixer.current) save(failedMixer.current) }
  function saveGuide(guide: boolean): void { save({ guide }) }
  function keepKey(next: Variant): void {
    if (next.key === key && next.gender === gender) return
    setKeyState(next.key); setGenderState(next.gender)
    save({ mixer_key: { key: next.key, gender: next.gender } })
  }

  function setTrack(name: TrackName, patch: Partial<TrackControls>): void {
    if (name === 'guide' && patch.db !== undefined) {
      takeAdoptedGuideDb()
      guideDraft.current = patch.db; markGuide({ dirty: true, saving: true })
      guideTimer.current?.()
      const db = patch.db
      guideTimer.current = timeout(() => { guideTimer.current = null; commitGuide(db) }, 600)
    }
    setControls((old) => ({ ...old, [name]: { ...old[name], ...patch } }))
  }
  function commitGuide(db: number): void {
    guideTimer.current?.(); guideTimer.current = null
    takeAdoptedGuideDb()
    if (guideSaved.current === db) { markGuide(!guidePending.current && !mixerPending.current ? { dirty: false, saving: false } : { dirty: false }); return }
    guideSaved.current = db
    markGuide({ saving: true })
    guidePending.current += 1
    guideQueue.current = guideQueue.current.then(async () => {
      try {
        const updated = await api.updateSong(song.id, { export_defaults: { guide_level_db: db } })
        if (guideSaved.current === db && guidePending.current === 1) {
          if (guideDraft.current === db) markGuide(!mixerPending.current ? { dirty: false, saving: false } : { dirty: false })
          latest.current.onSaved(updated)
        }
        setError('save', null)
      }
      catch (reason) { if (guideSaved.current === db && guidePending.current === 1) guideSaved.current = NaN; setError('save', errorMessage(reason, '가이드 음량을 저장하지 못했습니다.')) }
      finally {
        guidePending.current -= 1
        if (Number.isNaN(guideSaved.current) && guideDraft.current === db && !mixerPending.current) markGuide({ saving: false })
      }
    })
  }
  const dropOriginal = useCallback(() => setControls((old) => ({ ...old, original: { ...old.original, enabled: false } })), [])
  const dropGuide = useCallback(() => setControls((old) => ({ ...old, guide: { ...old.guide, enabled: false } })), [])
  return { controls, dropOriginal, dropGuide, key, gender, saving: guideSave.saving, setTrack, commitGuide, saveGuide, keepKey, retrySave }
}

export type MixerSettings = ReturnType<typeof useMixerSettings>
