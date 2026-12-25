import { Button, Checkbox, DecimalInput, Input, Modal, Progress, Select, Tabs, type SelectOption } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useCallback, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { PanelBoundary } from '@/features/errors/PanelBoundary'
import { MousePointerClick } from '@/components/icons'
import { LockTip } from '@/components/LockTip'
import { Spinner } from '@/components/Spinner'
import { TruncatedText } from '@/components/TruncatedText'
import { useConfirm } from '@/components/useConfirm'
import { useConfirmToast } from '@/components/confirmToast'
import type { OpenAlignmentHelp } from '@/features/songs/AlignmentHelp'
import { AlignmentNotice } from '@/features/songs/AlignmentNotice'
import { BoxOpacityInput } from '@/features/songs/BoxOpacityInput'
import { useRunningCloseToast } from '@/components/runningCloseToast'
import { CLEAN_LYRICS_DRAFT, LyricsEditor, lyricsUnsaved, sameLyricsDraft, type LyricsDraftStatus } from '@/features/songs/LyricsEditor'
import { IconAction } from '@/features/songs/IconAction'
import { exportDisabledReason, hasNotes, lyricsStatus } from '@/features/songs/songLogic'
import { ApiError, errorMessage, type AlignmentIssues, type Api, type ScreenSettingsPatch, type Song, type TimingBlock, type TimingProblem, type VocalNote, type Waveform } from '@/lib/api'
import { formatTime, parseTime } from './timeFormat'
import { characterRange, draftUpdates, resizeBlockExactly, sameSlotIssues } from './timelineLogic'
import { notesDraft, shownNotes } from './pitchLogic'
import { Timeline, TimelinePlaceholder } from './Timeline'
import { useEditHistory } from './useEditHistory'
import { useSongNotes } from './useSongNotes'
import { Monitor, MonitorPlaceholder } from './Monitor'
import { initialMonitorSettings, screenPatch } from './monitorSettings'
import { visualizerOn } from './visualizer'
import { VisualizerPicker } from './VisualizerPicker'
import { SubtitleFontCache } from './subtitleRenderer'
import { laneMutes } from './LaneHeads'
import { Mixer } from './Mixer'
import { playbackLock } from './playbackLock'
import { useMixer } from './useMixer'
import { SeekBar } from './SeekBar'
import { ModeSwitch, type EditorMode } from '@/features/practice/ModeSwitch'
import { practiceLock } from '@/features/practice/practiceLogic'
import { PracticeScreen, type PracticePlayback } from '@/features/practice/PracticeScreen'
import { recordingDesk } from '@/features/practice/recording/recordingDesk'
import { PLAYBACK_KEYS_HINT, usePlaybackKeys, type PlaybackHandlers } from './playbackKeys'
import type { LeaveDecision, LeaveGuardRegistration, LeaveReason, RegisterLeaveGuard } from './leaveGuards'
import type { ProjectStatus } from './projectSave'
import { EditorStatus } from './EditorStatus'
import { HeaderText } from './HeaderText'
import { PanelSeparator } from './PanelSeparator'
import { clamp, INSPECTOR_DEFAULT, INSPECTOR_MIN, inspectorMax, layoutStorage, MONITOR_RESERVE, readLayout, timelineDefault, timelineMax, timelineMin, writeLayout, type PanelLayout } from './panelLayout'
import { bridge } from '@/lib/bridge'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'

interface Props {
  api: Api
  song: Song
  visible: boolean
  busy: boolean
  makeOpen?: boolean
  exportOpen?: boolean
  initialIndex: number | null
  reloadKey: string | null
  jobProgress: ReactNode
  jobError?: string | null
  alignmentFailure?: AlignmentIssues | null
  helpOpen?: boolean
  onAlignmentHelp?: OpenAlignmentHelp
  onBack: () => void
  onSaved: (song: Song) => void
  onChanged: () => void
  onMake: () => Promise<boolean>
  onStartProxy?: () => Promise<boolean>
  onOpenMake?: () => void
  onOpenExport?: () => void
  onSaveProject?: () => void
  focusLyricsToken?: number
  registerTasteBridge?: (bridge: TasteBridge) => () => void
  registerLeaveGuard?: RegisterLeaveGuard
  project?: ProjectStatus
  sourceEntry?: { pending: boolean; onOpen: () => void }
}

const RESOLUTION_OPTIONS: SelectOption[] = [{ value: '1280x720', label: '1280×720' }, { value: '1920x1080', label: '1920×1080' }]
const BOX_TONE_OPTIONS: SelectOption[] = [{ value: 'dark', label: '어둡게' }, { value: 'light', label: '밝게' }, { value: 'auto', label: '배경에 맞추기' }]

export interface TasteBridge { position: number; duration: number; pause: () => void }

const INSPECTOR_TABS_CLASS_NAME = 'inspector-tabs flex min-h-0 flex-1 flex-col [&>[role=tablist]]:shrink-0 [&>[role=tabpanel]]:-mr-4 [&>[role=tabpanel]]:min-h-0 [&>[role=tabpanel]]:flex-1 [&>[role=tabpanel]]:overflow-y-auto [&>[role=tabpanel]]:pb-4'
const SCREEN_INPUT_KEYS = ['title-card-seconds', 'countdown-gap']
const NARROW_QUERY = '(max-width: 1099px)'

const narrowLists = new WeakMap<object, MediaQueryList | null>()
function narrowList(): MediaQueryList | null {
  let list = narrowLists.get(window)
  if (list === undefined) {
    list = typeof window.matchMedia === 'function' ? window.matchMedia(NARROW_QUERY) : null
    narrowLists.set(window, list)
  }
  return list
}
function subscribeNarrow(update: () => void): () => void {
  const list = narrowList()
  if (list) {
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }
  window.addEventListener('resize', update)
  return () => window.removeEventListener('resize', update)
}
function narrowNow(): boolean {
  if (typeof window === 'undefined') return false
  const list = narrowList()
  return list ? list.matches : window.innerWidth < 1100
}
const shortHeights = new WeakMap<object, boolean>()
function measureShortHeight(): boolean {
  const value = window.innerHeight < 640
  shortHeights.set(window, value)
  return value
}
function subscribeShortHeight(update: () => void): () => void {
  const resize = () => { measureShortHeight(); update() }
  measureShortHeight()
  window.addEventListener('resize', resize)
  return () => window.removeEventListener('resize', resize)
}
function shortHeightNow(): boolean {
  if (typeof window === 'undefined') return false
  return shortHeights.get(window) ?? measureShortHeight()
}

const NO_NOTES: VocalNote[] = []
const MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent)
const undoKeys = MAC ? 'Meta+Z' : 'Control+Z'
const redoKeys = MAC ? 'Meta+Shift+Z' : 'Control+Y Control+Shift+Z'
const undoLabel = MAC ? '⌘Z' : 'Ctrl+Z'
const redoLabel = MAC ? '⇧⌘Z' : 'Ctrl+Y'
const saveKeys = MAC ? 'Meta+S' : 'Control+S'
const saveLabel = MAC ? '⌘S' : 'Ctrl+S'

export function historyKey(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>, mac: boolean): 'undo' | 'redo' | null {
  if (event.altKey || !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return null
  const key = event.key.toLowerCase()
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo'
  return !mac && key === 'y' && !event.shiftKey ? 'redo' : null
}
interface UnsavedItem { text: string; batchim: boolean }
function unsavedPhrase(items: readonly (UnsavedItem | false)[]): string {
  const present = items.filter((item): item is UnsavedItem => item !== false)
  return present.map((item, index) => item.text + (index === present.length - 1 ? item.batchim ? '을' : '를' : index === present.length - 2 ? item.batchim ? '과' : '와' : ',')).join(' ')
}
export function ScreenApplying() {
  return <div className="absolute -inset-y-4 -right-4 left-0 z-30 bg-surface/70 backdrop-blur-sm">
    <div role="status" className="sticky top-24 flex flex-col items-center gap-3 px-6 py-8 text-center text-sm text-slate-700">
      <Spinner />
      <span>화면 설정을 적용하는 중입니다.</span>
      <Progress size="small" className="w-full" aria-label="진행률" />
    </div>
  </div>
}
function typingTarget(target: EventTarget | null): boolean {
  const element = target as { tagName?: unknown; isContentEditable?: unknown } | null
  return Boolean(element && (element.isContentEditable === true || (typeof element.tagName === 'string' && ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName))))
}

type DraftReporter = (key: string, draft: string | null) => void
type InvalidReporter = (key: string, invalid: boolean) => void
function useEditingReport(editKey: string | undefined, onDraft: DraftReporter | undefined, onInvalid: InvalidReporter | undefined): { draft: (draft: string | null) => void; invalid: (invalid: boolean) => void } {
  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => { if (editKey) { onDraft?.(editKey, null); onInvalid?.(editKey, false) } })
  }, [editKey, onDraft, onInvalid])
  return {
    draft: (draft) => { if (editKey) onDraft?.(editKey, draft) },
    invalid: (invalid) => { if (editKey) onInvalid?.(editKey, invalid) }
  }
}

function closest(target: EventTarget | null, selector: string): unknown {
  const element = target as { closest?: (selector: string) => unknown } | null
  return typeof element?.closest === 'function' ? element.closest(selector) : null
}
function inListbox(target: EventTarget | null): boolean { return Boolean(closest(target, '[role="listbox"]')) }

function TimeInput({ label, value, disabled, onCommit, editKey, onInputDraft, onInvalid }: { label: string; value: number; disabled: boolean; onCommit: (value: number) => boolean; editKey?: string; onInputDraft?: DraftReporter; onInvalid?: InvalidReporter }) {
  const id = useId()
  const [text, setTextState] = useState<string | null>(null)
  const [error, setError] = useState<'format' | 'range' | null>(null)
  const report = useEditingReport(editKey, onInputDraft, onInvalid)
  const reportInvalid = report.invalid
  const setText = (next: string | null) => { setTextState(next); report.draft(next) }
  function commit(): void {
    if (text === null) return
    const parsed = parseTime(text)
    if (parsed === null) { setError('format'); reportInvalid(true); return }
    if (!onCommit(parsed)) { setError('range'); reportInvalid(true); return }
    setText(null); setError(null); reportInvalid(false)
  }
  return <Input id={id} variant="box" inputSize="small" label={label} labelOption="sustain" hasError={Boolean(error)} aria-invalid={Boolean(error)} help={error && (error === 'format' ? '시각을 분:초 또는 초 형식으로 입력해 주세요.' : '곡 범위 안에서 글자마다 20ms 이상이어야 합니다.')} disabled={disabled} value={text ?? formatTime(value)} onChange={(event) => { setText(event.target.value); reportInvalid(false) }} onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} />
}

export function SecondsInput({ label, value, min, max, disabled, onCommit, editKey, onInputDraft, onInvalid }: { label: string; value: number; min: number; max: number; disabled: boolean; onCommit: (value: number) => boolean; editKey?: string; onInputDraft?: DraftReporter; onInvalid?: InvalidReporter }) {
  const [draft, setDraftState] = useState<string | null>(null)
  const report = useEditingReport(editKey, onInputDraft, onInvalid)
  const reportInvalid = report.invalid
  const setDraft = (next: string | null) => { setDraftState(next); report.draft(next) }
  function commit(typed: string): void {
    if (draft === null || disabled) return
    const number = Number(typed)
    if (typed.trim() && Number.isFinite(number) && number >= min && number <= max && !onCommit(number)) { reportInvalid(true); return }
    setDraft(null); reportInvalid(false)
  }
  return <DecimalInput variant="box" inputSize="small" containerProps={{ className: 'w-20' }} aria-label={label} min={min} max={max} step={0.5} disabled={disabled} value={draft ?? String(value)} onChange={(next) => { setDraft(next); reportInvalid(false) }} onBlur={(event) => commit(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} />
}

function useNotifiedState<T>(initial: T | (() => T), notify: () => void): [T, (next: T | ((previous: T) => T)) => void, { readonly current: T }] {
  const [value, setValue] = useState(initial)
  const now = useRef(value)
  const set = useCallback((next: T | ((previous: T) => T)) => {
    const resolved = typeof next === 'function' ? (next as (previous: T) => T)(now.current) : next
    if (Object.is(resolved, now.current)) return
    now.current = resolved; setValue(resolved); notify()
  }, [notify])
  return [value, set, now]
}

export function EditorScreen({ api, song, visible, busy, makeOpen = false, exportOpen = false, initialIndex, reloadKey, jobProgress, jobError, alignmentFailure, helpOpen = false, onAlignmentHelp, onBack, onSaved, onChanged, onMake, onStartProxy, onOpenMake, onOpenExport, onSaveProject, focusLyricsToken, registerTasteBridge, registerLeaveGuard, project, sourceEntry }: Props) {
  const registration = useRef<LeaveGuardRegistration | null>(null)
  const notifyUnsaved = useCallback(() => registration.current?.changed(), [])
  const [rows, setRows] = useState<TimingBlock[]>([])
  const [waveform, setWaveform] = useState<Waveform | null>(null)
  const [selected, setSelected] = useState<number | null>(initialIndex)
  const [selectionVersion, setSelectionVersion] = useState(0)
  const [problems, setProblems] = useState<TimingProblem[]>([])
  const history = useEditHistory((timingChanged) => { if (timingChanged) setProblems([]); notifyUnsaved() })
  const { edits } = history
  const drafts = edits.timing
  const songNotes = useSongNotes(api, song.id, song.status.notes, busy || song.status.separation !== 'ready')
  const [tab, setTab] = useState<'block' | 'lyrics' | 'screen'>('block')
  const [screen, setScreen, screenNow] = useNotifiedState(() => initialMonitorSettings(song), notifyUnsaved)
  const [screenDraft, setScreenDraft, screenDraftNow] = useNotifiedState(() => initialMonitorSettings(song), notifyUnsaved)
  const [fontCache] = useState(() => new SubtitleFontCache())
  const [opacityDraft, setOpacityDraft, opacityDraftNow] = useNotifiedState(() => String(initialMonitorSettings(song).boxOpacity), notifyUnsaved)
  const inputDrafts = useRef<Readonly<Record<string, string>>>({})
  const [inputDrafted, setInputDrafted] = useState(false)
  const [screenInputDrafted, setScreenInputDrafted] = useState(false)
  const markDraft = useCallback<DraftReporter>((key, draft) => {
    const current = inputDrafts.current
    if ((current[key] ?? null) === draft) return
    const next = { ...current }
    if (draft === null) delete next[key]; else next[key] = draft
    inputDrafts.current = next; setInputDrafted(Object.keys(next).length > 0); setScreenInputDrafted(SCREEN_INPUT_KEYS.some((screenKey) => screenKey in next)); notifyUnsaved()
  }, [notifyUnsaved])
  const invalidInputs = useRef(new Set<string>())
  const markInvalid = useCallback<InvalidReporter>((key, invalid) => { if (invalid) invalidInputs.current.add(key); else invalidInputs.current.delete(key) }, [])
  const [screenError, setScreenError] = useState<string | null>(null)
  const [screenPending, setScreenPending] = useState(false)
  const [applying, setApplying] = useState(false)
  const [backgroundRevision, setBackgroundRevision] = useState(0)
  const [titleEditing, setTitleEditing, titleEditingNow] = useNotifiedState(false, notifyUnsaved)
  const [titlePending, setTitlePending] = useState(false)
  const [title, setTitle, titleNow] = useNotifiedState(song.title, notifyUnsaved)
  const [titleError, setTitleError] = useState<string | null>(null)
  const titleRequest = useRef(false)
  const [artistEditing, setArtistEditing, artistEditingNow] = useNotifiedState(false, notifyUnsaved)
  const [artist, setArtist, artistNow] = useNotifiedState(song.artist ?? '', notifyUnsaved)
  const [seenFocusLyrics, setSeenFocusLyrics] = useState(0)
  const screenRequest = useRef(false)
  const [proxyFailureCycle, setProxyFailureCycle] = useState<string | null>(null)
  const [drawer, setDrawer] = useState(false)
  const [keyOpen, setKeyOpen] = useState(false)
  const [lyricsOpen, setLyricsOpen, lyricsOpenNow] = useNotifiedState(false, notifyUnsaved)
  const [lyricsActions, setLyricsActions] = useState<HTMLDivElement | null>(null)
  const [lyricsSubmitting, setLyricsSubmitting] = useState(false)
  const warnCloseWhileRunning = useRunningCloseToast(lyricsOpen && lyricsSubmitting)
  const [lyricsDraft, setLyricsDraft, lyricsDraftNow] = useNotifiedState(CLEAN_LYRICS_DRAFT, notifyUnsaved)
  const lyricsDirty = lyricsUnsaved(lyricsDraft, song.has_lyrics)
  const [position, setPosition] = useState(0)
  const [sourceDuration, setSourceDuration] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [repeating, setRepeating] = useState(false)
  const [monitorFits, setMonitorFits] = useState(() => typeof window === 'undefined' || window.innerHeight >= 640)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [timingLoad, setTimingLoad] = useState<{ key: string; api: Api; status: 'ready' | 'error' } | null>(null)
  const [waveLoad, setWaveLoad] = useState<{ key: string; api: Api; status: 'ready' | 'error' } | null>(null)
  const [layout, setLayout] = useState<PanelLayout>(() => readLayout(layoutStorage()))
  const [inspectorDrag, setInspectorDrag] = useState<number | null>(null)
  const [timelineDrag, setTimelineDrag] = useState<number | null>(null)
  const [timelineRoom, setTimelineRoom] = useState<number | null>(null)
  const [reveal, setReveal] = useState(0)
  const drawerRef = useRef<HTMLElement>(null)
  const settingsButton = useRef<HTMLButtonElement>(null)
  const request = useRef(false)
  const saveRequest = useRef(false)
  const pitchHeld = useRef(false)
  const timingSequence = useRef(0)
  const headerRef = useRef<HTMLElement>(null)
  const controlsRef = useRef<HTMLDivElement>(null)
  const mixerRef = useRef<HTMLDivElement>(null)
  const timelineRef = useRef<HTMLDivElement>(null)
  const proxyAttempted = useRef(false)
  const workCycle = song.job && song.job.kind !== 'proxy' ? song.job.job_id : song.last_job?.id ?? ''
  const proxyCycle = useRef(workCycle)
  const retryAfterWork = useRef(Boolean((song.job && song.job.kind !== 'proxy') || (song.last_job && song.last_proxy_job && song.last_job.created_at > song.last_proxy_job.created_at)))
  const { confirm, cancel: cancelConfirmation, dialog } = useConfirm()
  const confirmReset = useConfirmToast(visible ? edits : null)
  const narrow = useSyncExternalStore(subscribeNarrow, narrowNow, narrowNow)
  const shortHeight = useSyncExternalStore(subscribeShortHeight, shortHeightNow, shortHeightNow)
  const drawerMode = narrow || !monitorFits
  if (focusLyricsToken && focusLyricsToken !== seenFocusLyrics) {
    setSeenFocusLyrics(focusLyricsToken)
    setTab('lyrics'); if (drawerMode) setDrawer(true)
  }
  const dirtyCount = Object.keys(drafts).length
  const notesDirty = edits.notes !== undefined
  const dirty = dirtyCount > 0 || notesDirty
  const dirtyWhat = [dirtyCount > 0 && '타이밍', notesDirty && '음정'].filter(Boolean).join('과 ')
  const typing = inputDrafted || (titleEditing && title.trim() !== song.title) || (artistEditing && artist.trim() !== (song.artist ?? '')) || opacityDraft !== String(screenDraft.boxOpacity)
  const projectChanged = Boolean(onSaveProject && (project?.dirty || typing))
  const saveBlocked = pending ? '저장하는 중입니다' : busy && (dirty || !projectChanged) ? '작업 중에는 저장할 수 없습니다' : !dirty && !projectChanged ? '저장할 변경이 없습니다' : null
  const sourceless = !song.source
  const unmade = song.status.separation === 'none' && song.status.notes === 'none'
  const makeLabel = unmade ? '만들기' : '다시 만들기'
  const pendingWrites = useRef(new Set<Promise<boolean>>())
  const timingKey = JSON.stringify([song.id, song.lyrics_revision, song.status.alignment, reloadKey])
  const waveKey = JSON.stringify([song.id, song.status.separation])
  const timingStatus = timingLoad?.key === timingKey && timingLoad.api === api ? timingLoad.status : 'loading'
  const waveStatus = waveLoad?.key === waveKey && waveLoad.api === api ? waveLoad.status : 'loading'
  const activeWaveform = waveStatus === 'ready' ? waveform : null
  const blocks = song.has_lyrics && song.status.alignment === 'ready' && timingStatus === 'ready' ? rows.map((row) => drafts[row.index] ?? row) : []
  const lines = useMemo(() => song.has_lyrics && song.status.alignment === 'ready' ? rows.map((row) => drafts[row.index] ?? row).flatMap(({ chars, text }) => chars.length ? [{ start: chars[0].start, text }] : []) : [], [song.has_lyrics, song.status.alignment, rows, drafts])
  const resetIndices = new Set(Object.entries(drafts).filter(([, value]) => value === null).map(([index]) => Number(index)))
  const block = blocks.find((row) => row.index === selected)
  const range = block && characterRange(block)
  const localIssues = sameSlotIssues(blocks, drafts)
  const blockIssues = block ? [...problems.filter((item) => item.index === block.index), ...localIssues.filter((item) => item.index === block.index && !problems.some((server) => server.index === item.index && server.code === item.code))] : []
  const firstProblem = problems[0]
  const problemBlockExists = firstProblem ? rows.some((row) => row.index === firstProblem.index) : false
  const emptyState = !song.has_lyrics ? 'no-lyrics' : song.status.alignment !== 'ready' ? 'needs-alignment' : timingStatus === 'ready' ? 'empty' : timingStatus
  const duration = activeWaveform?.duration ?? sourceDuration
  const { clock: mixerClock, mixer } = useMixer({ api, song, visible, position, duration, setPosition, playing, setPlaying, repeating, setRepeating, block, onSaved })
  const [mode, setMode] = useState<EditorMode>(() => recordingDesk.keptFor(song.id) ? 'practice' : 'edit')
  const practicePause = useRef<(() => void) | null>(null)
  const practiceLocked = practiceLock(song)
  if (mode === 'practice' && practiceLocked !== null) setMode('edit')
  const practicing = mode === 'practice' && practiceLocked === null
  const editorRoot = useRef<HTMLDivElement>(null)
  const practiceRoot = useRef<HTMLElement>(null)
  const shownPracticing = useRef(practicing)
  useApplyEffect(() => {
    if (shownPracticing.current === practicing) return
    shownPracticing.current = practicing
    const focusLost = document.activeElement === null || document.activeElement === document.body
    if (focusLost) (practicing ? practiceRoot : editorRoot).current?.focus()
  }, [practicing])
  const mixerLock = playbackLock(mixer)
  const playable = mixerLock === null
  const playLock = mixerLock && sourceless ? '먼저 음원을 넣어 주세요.' : mixerLock
  const windowWidth = typeof window !== 'undefined' && typeof window.innerWidth === 'number' ? window.innerWidth : 1280
  const windowHeight = typeof window !== 'undefined' && typeof window.innerHeight === 'number' ? window.innerHeight : 800
  const inspectorLimit = inspectorMax(windowWidth)
  const inspectorWidth = clamp(inspectorDrag ?? layout.inspectorWidth ?? INSPECTOR_DEFAULT, INSPECTOR_MIN, inspectorLimit)
  const detailMin = timelineMin(shortHeight)
  const detailMax = timelineRoom ?? timelineMax(windowHeight, 0, shortHeight)
  const detailChosen = timelineDrag ?? layout.timelineHeight
  const detailHeight = detailChosen === undefined ? undefined : clamp(detailChosen, detailMin, detailMax)

  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => cancelConfirmation())
  }, [api, song.id, song.has_lyrics, song.lyrics_revision, song.status.alignment, busy, visible, edits, rows, selected, lyricsOpen, lyricsDirty, cancelConfirmation])
  useApplyEffect(() => {
    if (proxyCycle.current !== workCycle) { proxyCycle.current = workCycle; proxyAttempted.current = false; retryAfterWork.current = true }
    if (song.job?.kind === 'proxy') { proxyAttempted.current = true; retryAfterWork.current = false; return }
    if (!visible || !song.source?.video || song.status.separation !== 'ready' || song.preview_video === 'ready' || busy || makeOpen || song.job || proxyAttempted.current || !onStartProxy) return
    if (song.last_proxy_job?.status === 'failed' && !retryAfterWork.current) return
    proxyAttempted.current = true
    retryAfterWork.current = false
    void onStartProxy().then((started) => { if (proxyCycle.current === workCycle) setProxyFailureCycle(started ? null : workCycle) })
  }, [visible, busy, makeOpen, workCycle, song.source?.video, song.status.separation, song.preview_video, song.job, song.last_proxy_job, onStartProxy])
  useAbortableEffect((signal) => {
    if (song.status.separation !== 'ready') return
    void api.getWaveform(song.id, 10000).then((wave) => { if (!signal.aborted) { setWaveform(wave); setWaveLoad({ key: waveKey, api, status: 'ready' }) } }).catch((reason: unknown) => { if (!signal.aborted) { setWaveLoad({ key: waveKey, api, status: 'error' }); setError(errorMessage(reason, '파형을 불러오지 못했습니다.')) } })
  }, [api, song.id, song.status.separation, waveKey])
  useAbortableEffect((signal) => {
    const sequence = ++timingSequence.current
    if (busy || !song.has_lyrics || song.status.alignment !== 'ready') return
    void api.getEditorTiming(song.id).then((result) => {
      if (timingSequence.current !== sequence) return
      setRows(result.blocks)
      setSelected((previous) => previous !== null && result.blocks.some((row) => row.index === previous) ? previous : result.blocks[0]?.index ?? null)
      setTimingLoad({ key: timingKey, api, status: 'ready' })
      setError(null)
    }).catch((reason: unknown) => { if (timingSequence.current === sequence) { setTimingLoad({ key: timingKey, api, status: 'error' }); setError(errorMessage(reason, '타이밍을 불러오지 못했습니다.')) } })
    signal.addEventListener('abort', () => { if (timingSequence.current === sequence) timingSequence.current += 1 })
  }, [api, song.id, song.has_lyrics, song.status.alignment, busy, timingKey])
  useAbortableEffect((signal) => {
    const header = headerRef.current; const controls = controlsRef.current; const timeline = timelineRef.current; const mixerElement = mixerRef.current
    if (!header || !controls || !timeline || !mixerElement) return
    const measure = () => {
      if (!narrow) mixerElement.style.width = `${window.innerWidth - inspectorWidth}px`
      const mixerHeight = mixerElement.getBoundingClientRect().height
      mixerElement.style.width = ''
      const detail = timeline.querySelector<HTMLElement>('[data-detail-size]')
      const overhead = timeline.getBoundingClientRect().height - (detail?.getBoundingClientRect().height ?? 0)
      const other = header.getBoundingClientRect().height + controls.getBoundingClientRect().height + mixerHeight + overhead
      setMonitorFits(window.innerHeight >= other + timelineMin(shortHeight) + MONITOR_RESERVE)
      setTimelineRoom(timelineMax(window.innerHeight, other, shortHeight))
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(header); observer?.observe(controls); observer?.observe(timeline); observer?.observe(mixerElement)
    const contents = typeof MutationObserver === 'undefined' ? null : new MutationObserver(measure)
    contents?.observe(mixerElement, { childList: true, characterData: true, subtree: true })
    window.addEventListener('resize', measure)
    signal.addEventListener('abort', () => { observer?.disconnect(); contents?.disconnect(); window.removeEventListener('resize', measure) })
  }, [waveform, shortHeight, narrow, inspectorWidth])

  function saveLayout(patch: PanelLayout): void {
    const next: PanelLayout = { ...layout, ...patch }
    if (next.inspectorWidth === undefined) delete next.inspectorWidth
    if (next.timelineHeight === undefined) delete next.timelineHeight
    setLayout(next); writeLayout(layoutStorage(), next)
  }
  function choose(index: number, openInspector = true): void { setSelected(index); if (openInspector) setSelectionVersion((previous) => previous + 1); setTab('block'); if (drawerMode && openInspector) setDrawer(true) }
  function step(direction: 'undo' | 'redo'): void { if (!saveRequest.current && !pitchHeld.current) history.step(direction) }
  function historyKeydown(event: KeyboardEvent): void {
    const action = historyKey(event, MAC)
    if (!action || typingTarget(event.target) || request.current) return
    const dialog = closest(event.target, '[role="dialog"]')
    if (dialog && dialog !== drawerRef.current) return
    event.preventDefault()
    step(action)
  }
  function update(change: TimingBlock | TimingBlock[], gesture?: string): void {
    if (saveRequest.current) return
    const next = { ...history.now.current.timing }
    for (const item of Array.isArray(change) ? change : [change]) {
      const original = rows.find((row) => row.index === item.index)
      if (!original) continue
      if (JSON.stringify(original) === JSON.stringify(item)) delete next[item.index]
      else next[item.index] = item
    }
    history.record({ timing: next }, gesture ?? null)
  }
  function resetBlock(): void {
    if (!block || saveRequest.current) return
    const next = { ...history.now.current.timing }
    if (block.index in next) delete next[block.index]
    else if (block.modified) next[block.index] = null
    history.record({ timing: next }, null)
  }
  function changeNotes(next: VocalNote[] | null, gesture?: string): void {
    if (saveRequest.current || busy || !songNotes.value) return
    history.record({ notes: notesDraft(next, songNotes.value) }, gesture ?? null)
  }
  function leaveBlocked(): string | null {
    if (saveRequest.current) return '편집한 내용을 저장하는 중이라 지금은 이동할 수 없어요. 저장이 끝난 뒤 다시 시도해 주세요.'
    return request.current ? '' : null
  }
  async function confirmLeave(reason: LeaveReason = 'navigate'): Promise<LeaveDecision> {
    const blocked = leaveBlocked()
    if (blocked !== null) return { blocked }
    const timing = dirtyCount > 0
    const lyrics = lyricsOpen && lyricsDirty
    const screenChanged = screenUnapplied()
    const recording = recordingDesk.unsaved(song.id)
    if (!timing && !notesDirty && !lyrics && !screenChanged && !recording) return true
    request.current = true
    try {
      const what = unsavedPhrase([timing && { text: `블록 ${dirtyCount}개의 타이밍`, batchim: true }, notesDirty && { text: '음정', batchim: true }, lyrics && { text: '가사', batchim: false }, screenChanged && { text: '화면 설정', batchim: true }, recording && { text: '녹음', batchim: true }])
      const close = reason === 'close'
      return await confirm({ title: '편집기 닫기', message: `저장하지 않은 ${what} 버리고 ${close ? '닫을까요?' : '이동할까요?'}`, action: close ? '버리고 닫기' : '버리고 이동' })
    } finally { request.current = false }
  }
  async function back(): Promise<void> {
    if (!visible || request.current || saveRequest.current) return
    if (registerLeaveGuard) { onBack(); return }
    if (await confirmLeave() === true) { mixer.pause(); recordingDesk.discard(song.id); onBack() }
  }
  async function openAction(action: 'make' | 'export'): Promise<void> {
    if (!visible || mixer.guideSaving || screenRequest.current || titleRequest.current || (busy && !(action === 'export' && song.job?.kind === 'export')) || request.current || saveRequest.current) return
    request.current = true
    try {
      const screenChanged = action === 'export' && screenUnapplied()
      if ((dirty || screenChanged) && !await confirm(action === 'export' ? { title: '내보내기', message: `${[dirty ? `저장하지 않은 ${dirtyWhat}` : '', screenChanged ? '적용하지 않은 화면 설정' : ''].filter(Boolean).join('과 ')}은 내보내기에 반영되지 않습니다. 계속할까요?`, action: '계속' } : { title: makeLabel, message: `저장하지 않은 ${dirtyWhat}이 있습니다. ${makeLabel}를 열까요?`, action: '열기' })) return
      if (action === 'export') onOpenExport?.(); else onOpenMake?.()
    } finally { request.current = false }
  }
  function trackWrite(write: Promise<boolean>): Promise<boolean> {
    pendingWrites.current.add(write)
    void write.finally(() => { pendingWrites.current.delete(write) })
    return write
  }
  async function settleWrites(): Promise<boolean> {
    const writes = [...pendingWrites.current]
    if (writes.length === 0) return true
    const results = await Promise.all(writes)
    return !results.includes(false)
  }
  async function settleForChain(): Promise<string | null> {
    const notes: string[] = []
    if (!await settleWrites()) notes.push('제목·가수·화면 설정 수정을 저장하지 못했어요.')
    if (invalidInputs.current.size > 0) notes.push('잘못 입력했거나 반영하지 못한 시각·초 값이 있어요.')
    return notes.length > 0 ? notes.join(' ') : null
  }
  function editTitle(editing: boolean): void { if (editing) setTitle(song.title); else setTitleError(null); setTitleEditing(editing) }
  function editArtist(editing: boolean): void { if (editing) setArtist(song.artist ?? ''); else setTitleError(null); setArtistEditing(editing) }
  async function saveTitle(draft: string): Promise<boolean> {
    const value = draft.trim()
    if (!value) { setTitleError('곡 제목은 비워 둘 수 없습니다.'); return false }
    if (value === song.title) { setTitleEditing(false); setTitleError(null); return true }
    if (titleRequest.current || screenRequest.current) { setTitleError('설정 저장이 끝난 뒤 다시 시도해 주세요.'); return false }
    titleRequest.current = true; setTitlePending(true)
    try { onSaved(await api.updateSong(song.id, { title: value })); setTitleEditing(false); setTitleError(null); return true }
    catch (reason) { setTitleError(errorMessage(reason, '제목을 저장하지 못했습니다.')); return false }
    finally { titleRequest.current = false; setTitlePending(false) }
  }
  async function saveArtist(draft: string): Promise<boolean> {
    const value = draft.trim()
    if (value === (song.artist ?? '')) { setArtistEditing(false); setTitleError(null); return true }
    if (titleRequest.current || screenRequest.current) { setTitleError('설정 저장이 끝난 뒤 다시 시도해 주세요.'); return false }
    titleRequest.current = true; setTitlePending(true)
    try { onSaved(await api.updateSong(song.id, { artist: value })); setArtistEditing(false); setTitleError(null); return true }
    catch (reason) { setTitleError(errorMessage(reason, '가수를 저장하지 못했습니다.')); return false }
    finally { titleRequest.current = false; setTitlePending(false) }
  }
  function screenUnapplied(): boolean {
    return Object.keys(screenPatch(screenNow.current, screenDraftNow.current)).length > 0
  }
  function editScreen(patch: Partial<typeof screen>): void {
    setScreenDraft((current) => ({ ...current, ...patch }))
  }
  function applyScreen(): void {
    const next = screenDraftNow.current
    const patch: ScreenSettingsPatch = screenPatch(screenNow.current, next)
    if (Object.keys(patch).length === 0 || screenRequest.current || titleRequest.current || busy) return
    screenRequest.current = true; setScreenPending(true); setApplying(true); setScreenError(null)
    void trackWrite((async () => {
      try { onSaved(await api.updateSong(song.id, { export_defaults: patch })); setScreen(next); return true }
      catch (reason) { setScreenError(errorMessage(reason, '화면 설정을 저장하지 못했습니다.')); return false }
      finally { screenRequest.current = false; setScreenPending(false); setApplying(false) }
    })())
  }
  function revertScreen(): void {
    setScreenDraft(screenNow.current); setOpacityDraft(String(screenNow.current.boxOpacity)); setScreenError(null)
  }
  async function changeBackground(remove: boolean): Promise<void> {
    if (screenRequest.current || titleRequest.current || busy) return
    screenRequest.current = true; setScreenPending(true); setScreenError(null)
    const previous = screenNow.current
    let imageSaved = false
    try {
      const path = remove ? null : await bridge().openFile({ title: '배경 이미지 선택', filters: [{ name: '이미지', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })
      if (!remove && !path) return
      const changed = remove ? await api.deleteBackground(song.id) : await api.setBackground(song.id, path!)
      imageSaved = true
      onSaved(changed); setBackgroundRevision((value) => value + 1)
      const persisted = initialMonitorSettings(changed)
      if (screenDraftNow.current.background === 'image' && !changed.background) editScreen({ background: persisted.background })
      if (remove && previous.background !== 'image') { setScreen(persisted); return }
      const background = remove ? (changed.source?.video ? 'source' : 'solid') : 'image'
      const saved = await api.updateSong(song.id, { export_defaults: { background, box: previous.box } }).catch((reason: unknown) => { setScreen(persisted); throw reason })
      onSaved(saved); setScreen(initialMonitorSettings(saved)); if (!remove || screenDraftNow.current.background === 'image') editScreen({ background })
    } catch (reason) { setScreenError(imageSaved ? `${remove ? '배경 이미지는 지웠지만' : '배경 이미지는 저장했지만'} 화면 설정을 저장하지 못했습니다. ${errorMessage(reason, '')}`.trim() : errorMessage(reason, remove ? '배경 이미지를 지우지 못했습니다.' : '배경 이미지를 선택하지 못했습니다.')) }
    finally { screenRequest.current = false; setScreenPending(false) }
  }
  function discard(): void {
    if (!dirty || request.current || saveRequest.current) return
    const what = [dirtyCount > 0 && `블록 ${dirtyCount}개`, notesDirty && '음정'].filter(Boolean).join('와 ')
    confirmReset({ message: `저장하지 않은 ${what}의 수정을 되돌릴까요?`, action: '초기화', onConfirm: () => { if (request.current || saveRequest.current) return; history.replace({ timing: {}, notes: undefined }); setProblems([]) } })
  }
  async function openLyrics(): Promise<void> {
    if (!visible || busy || request.current || saveRequest.current) return
    request.current = true
    try {
      if (dirtyCount && !await confirm({ title: '가사 편집', message: '가사를 정렬하면 저장하지 않은 타이밍이 바뀔 수 있습니다. 가사 편집을 열까요?', action: '열기' })) return
      setLyricsDraft(CLEAN_LYRICS_DRAFT); setLyricsSubmitting(false); setLyricsOpen(true)
    } finally { request.current = false }
  }
  async function closeLyrics(): Promise<void> {
    if (request.current) return
    request.current = true
    try {
      if (lyricsSubmitting) { warnCloseWhileRunning({ label: '가사 저장하기', onClose: () => setLyricsOpen(false) }); return }
      if (lyricsDirty && !await confirm({ title: '가사 편집 닫기', message: '저장하지 않은 가사가 있습니다. 닫을까요?', action: '닫기' })) return
      setLyricsOpen(false)
    } finally { request.current = false }
  }
  async function save(): Promise<boolean> {
    const { timing, notes } = history.now.current
    const timingEdited = Object.keys(timing).length > 0
    if ((!timingEdited && notes === undefined) || pending || busy || !visible || saveRequest.current) return false
    saveRequest.current = true
    timingSequence.current += 1
    setPending(true); setError(null)
    let changed = false
    try {
      if (timingEdited) {
        const result = await api.saveTimingBlocks(song.id, draftUpdates(timing))
        changed = true
        timingSequence.current += 1
        setTimingLoad({ key: timingKey, api, status: 'ready' })
        setRows(result.blocks); history.replace({ timing: {} }); setProblems(result.problems)
      }
    } catch (reason) {
      setProblems(reason instanceof ApiError ? reason.problems : [])
      return finishSave(errorMessage(reason, '타이밍을 저장하지 못했습니다.'), changed)
    }
    try {
      if (notes !== undefined) {
        songNotes.receive(await api.saveNotes(song.id, notes))
        changed = true
        history.replace({ notes: undefined })
      }
    } catch (reason) { return finishSave(errorMessage(reason, '음정을 저장하지 못했습니다.'), changed) }
    return finishSave(null, changed)
  }
  function finishSave(failure: string | null, changed: boolean): boolean {
    saveRequest.current = false; setPending(false); setError(failure)
    if (changed) onChanged()
    return failure === null
  }
  function editsUnsaved(): boolean {
    const { timing, notes } = history.now.current
    return Object.keys(timing).length > 0 || notes !== undefined
  }
  async function flushForProjectSave(): Promise<string | null> {
    const notes: string[] = []
    if (!await settleWrites()) notes.push('저장하지 못한 제목·가수·화면 설정 수정은 프로젝트 파일에 들어가지 않았어요.')
    if (editsUnsaved() && !await save()) {
      const { timing, notes: pitch } = history.now.current
      const what = [Object.keys(timing).length > 0 && '타이밍', pitch !== undefined && '음정'].filter(Boolean).join('·')
      notes.push(`반영하지 못한 ${what} 수정은 프로젝트 파일에 들어가지 않았어요.`)
    }
    if (lyricsOpen && lyricsDirty) notes.push('저장하지 않은 가사 편집은 프로젝트 파일에 들어가지 않았어요.')
    if (screenUnapplied()) notes.push('적용하지 않은 화면 설정은 프로젝트 파일에 들어가지 않았어요.')
    return notes.length > 0 ? notes.join(' ') : null
  }
  function unsavedNow(): boolean {
    const currentScreen = screenDraftNow.current
    const inputValues: Readonly<Record<string, string | undefined>> = {
      'block-start': range ? formatTime(range[0]) : undefined,
      'block-end': range ? formatTime(range[1]) : undefined,
      'title-card-seconds': String(currentScreen.titleCard?.seconds ?? 5),
      'countdown-gap': String(currentScreen.countdown?.min_gap ?? 5)
    }
    const typing = Object.entries(inputDrafts.current).some(([key, draft]) => draft !== inputValues[key])
      || (titleEditingNow.current && titleNow.current.trim() !== song.title)
      || (artistEditingNow.current && artistNow.current.trim() !== (song.artist ?? ''))
      || opacityDraftNow.current !== String(currentScreen.boxOpacity)
    return editsUnsaved() || (lyricsOpenNow.current && lyricsUnsaved(lyricsDraftNow.current, song.has_lyrics)) || typing || screenUnapplied() || recordingDesk.unsaved(song.id)
  }
  const playback: PlaybackHandlers = {
    playable,
    duration,
    now: () => mixerClock.current.currentTime,
    toggle: () => { if (playing) { setRepeating(false); mixer.pause() } else void mixer.playAll() },
    beginSeek: () => mixer.beginScrub(),
    moveSeek: (time) => { mixer.scrubTo(time); setReveal((value) => value + 1) },
    endSeek: (time) => { void mixer.endScrub(time); if (practicing) mixer.pause(); setReveal((value) => value + 1) }
  }
  async function changeMode(next: EditorMode): Promise<void> {
    practicePause.current?.()
    if (next === 'edit' && recordingDesk.unsaved(song.id)) {
      if (!await confirm({ title: '녹음 버리기', message: '내보내지 않은 녹음을 버리고 편집으로 갈까요?', action: '버리고 이동' })) return
    }
    recordingDesk.discard(song.id)
    mixer.pause(); setRepeating(false); setMode(next)
  }
  const modalOpen = lyricsOpen || keyOpen || makeOpen || exportOpen || helpOpen
  const latest = useLatestRef({
    modalOpen,
    playback,
    position,
    duration,
    playing,
    mixer,
    historyKeydown,
    blocked: leaveBlocked,
    ask: confirmLeave,
    discardRecording: () => recordingDesk.discard(song.id),
    pause: () => { mixer.pause(); practicePause.current?.() },
    flush: flushForProjectSave,
    settle: settleForChain,
    unsaved: unsavedNow,
    busy: () => saveRequest.current || request.current || pendingWrites.current.size > 0 || invalidInputs.current.size > 0 || ((titleEditing || artistEditing) && titleError !== null)
  })
  useAbortableEffect((signal) => {
    const registered = registerLeaveGuard?.({ blocked: () => latest.current.blocked(), ask: (reason) => latest.current.ask(reason), onLeave: () => { latest.current.pause(); latest.current.discardRecording() }, settle: () => latest.current.settle(), beforeSave: () => latest.current.flush(), unsaved: () => latest.current.unsaved(), busy: () => latest.current.busy() }) ?? null
    registration.current = registered
    signal.addEventListener('abort', () => { registered?.(); registration.current = null })
  }, [registerLeaveGuard, latest])
  useApplyEffect(notifyUnsaved, [notifyUnsaved, song.has_lyrics])
  useAbortableEffect((signal) => { signal.addEventListener('abort', recordingDesk.subscribe(notifyUnsaved)) }, [notifyUnsaved])
  useAbortableEffect((signal) => {
    const unregister = registerTasteBridge?.({
      get position() { return latest.current.position },
      get duration() { return latest.current.duration },
      pause: () => { if (latest.current.playing) latest.current.mixer.pause(); practicePause.current?.() }
    })
    if (unregister) signal.addEventListener('abort', unregister)
  }, [registerTasteBridge, latest])
  useAbortableEffect((signal) => {
    if (!drawerMode || !drawer || practicing) return
    drawerRef.current?.focus()
    const escape = (event: KeyboardEvent) => {
      if (latest.current.modalOpen || request.current || inListbox(event.target)) return
      if (event.key === 'Escape') { setDrawer(false); settingsButton.current?.focus(); return }
      if (event.key !== 'Tab' || !drawerRef.current) return
      const items = Array.from(drawerRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]')).filter((item) => !item.closest('[hidden]') && item.getClientRects().length > 0)
      if (!items.length) { event.preventDefault(); drawerRef.current.focus(); return }
      const current = items.indexOf(document.activeElement as HTMLElement)
      if (event.shiftKey && current <= 0) { event.preventDefault(); items[items.length - 1].focus() }
      else if (!event.shiftKey && (current < 0 || current === items.length - 1)) { event.preventDefault(); items[0].focus() }
    }
    document.addEventListener('keydown', escape)
    signal.addEventListener('abort', () => document.removeEventListener('keydown', escape))
  }, [drawerMode, drawer, practicing, latest])
  const keysEnabled = visible && !practicing && !modalOpen
  useAbortableEffect((signal) => {
    if (!keysEnabled) return
    const keydown = (event: KeyboardEvent) => latest.current.historyKeydown(event)
    window.addEventListener('keydown', keydown)
    signal.addEventListener('abort', () => window.removeEventListener('keydown', keydown))
  }, [keysEnabled, latest])
  usePlaybackKeys(keysEnabled, latest)
  const notesLock = song.status.notes !== 'ready' ? '만들기를 마치면 음정을 고칠 수 있습니다.' : songNotes.error ?? (songNotes.value ? null : '음표를 불러오는 중입니다.')
  const pitch = {
    notes: songNotes.value ? shownNotes(edits.notes, songNotes.value) : NO_NOTES,
    edited: edits.notes === undefined ? songNotes.value?.edited ?? false : edits.notes !== null,
    editable: !pending && !busy,
    lock: notesLock,
    error: song.status.notes === 'ready' ? songNotes.error : null,
    semitones: mixer.playKey,
    onChange: changeNotes,
    onHold: (held: boolean) => { pitchHeld.current = held }
  }
  const needsAttention = blocks.filter((row) => row.issue && !row.resolved)
  const nextAttention = needsAttention.find((row) => row.index > (selected ?? -1)) ?? needsAttention[0]
  const timeLock = activeWaveform || waveStatus === 'error' ? null : '파형을 불러오는 동안 시각을 바꿀 수 없습니다.'
  const blockPanel = () => block && range ? <div className="space-y-3 pt-3 text-sm">
    <strong>{block.index + 1}</strong><p className="break-words">{block.text}</p>
    <LockTip fill reason={timeLock}>
      <TimeInput key={`${block.index}-start`} label="줄 시작(첫 글자)" editKey="block-start" onInputDraft={markDraft} onInvalid={markInvalid} value={range[0]} disabled={pending || !activeWaveform} onCommit={(value) => { const next = resizeBlockExactly(block, value, range[1], duration); if (!next) return false; update(next); return true }} />
      <TimeInput key={`${block.index}-end`} label="줄 끝(마지막 글자)" editKey="block-end" onInputDraft={markDraft} onInvalid={markInvalid} value={range[1]} disabled={pending || !activeWaveform} onCommit={(value) => { const next = resizeBlockExactly(block, range[0], value, duration); if (!next) return false; update(next); return true }} />
    </LockTip>
    {waveStatus === 'error' && <p role="status" className="text-slate-600">파형을 불러오지 못해 시각을 바꿀 수 없습니다.</p>}
    <ul className="ui-scrollbar max-h-36 space-y-1 overflow-auto" aria-label="글자별 시각">{block.chars.map((char, index) => <li key={index}>{char.text} · {formatTime(char.start)} ~ {formatTime(char.end)}</li>)}</ul>
    <p>{block.issue && !block.resolved ? block.issue === 'failed' ? '손으로 맞춰야 함' : '확인 권장' : block.modified ? '수정됨' : '자동 타이밍'}{block.index in drafts ? drafts[block.index] === null ? ' · 자동값 복원 예정 · 저장 안 됨' : ' · 저장 안 됨' : ''}</p>
    {blockIssues.map((problem, index) => <p key={`${problem.code}-${index}`} role={problem.level === 'error' ? 'alert' : 'status'} className={problem.level === 'error' ? 'text-rose-700' : 'text-amber-700'}>{problem.message}</p>)}
    <Button size="small" variant="secondary" appearance="outlined" disabled={pending || (!(block.index in drafts) && !block.modified)} onClick={resetBlock}>이 블록 되돌리기</Button>
    <div className="flex flex-wrap gap-1"><Button size="small" variant="secondary" appearance="outlined" disabled={!blocks.some((row) => row.index === block.index - 1)} onClick={() => choose(block.index - 1)}>이전 블록</Button><Button size="small" variant="secondary" appearance="outlined" disabled={!blocks.some((row) => row.index === block.index + 1)} onClick={() => choose(block.index + 1)}>다음 블록</Button><Button size="small" variant="secondary" appearance="outlined" disabled={!nextAttention} onClick={() => { if (nextAttention) choose(nextAttention.index) }}>다음 맞춰야 할 줄</Button></div>
  </div> : <div className="flex flex-col items-center gap-2 px-4 py-12 text-center text-sm text-slate-500"><MousePointerClick size={32} aria-hidden="true" className="text-slate-300" /><p>블록을 선택하여 편집</p></div>
  const failedAlignment = song.status.alignment !== 'ready' && song.last_alignment_result === 'failure' ? alignmentFailure ?? null : null
  const lyricsPanel = () => <div className="space-y-3 pt-3 text-sm"><AlignmentNotice label={lyricsStatus(song)} failure={failedAlignment} logPath={song.alignment_issues?.log_path ?? failedAlignment?.log_path ?? song.last_alignment_log ?? null} onHelp={onAlignmentHelp} /><Button size="small" disabled={busy || sourceless} onClick={() => void openLyrics()}>가사 편집</Button>{needsAttention.length > 0 && <><h3 className="font-semibold">맞춰야 할 줄</h3><ul className="space-y-1">{needsAttention.map((row) => <li key={row.index}><Button type="button" appearance="link" onClick={() => choose(row.index)}>{row.index + 1}. {row.text}</Button></li>)}</ul></>}</div>
  const visualizerLock = sourceless || hasNotes(song) ? null : song.status.notes === 'ready' ? '이 곡에 음표가 없습니다.' : '먼저 만들기를 마쳐 주세요.'
  const visualizer = { square: hasNotes(song) ? screenDraft.squareView ?? 'off' : 'off', wide: hasNotes(song) ? screenDraft.wideView ?? 'off' : 'off' } as const
  const boxLock = sourceless || screenDraft.box || visualizerOn(visualizer) ? null : '자막 박스나 비주얼라이저를 켜면 바꿀 수 있습니다.'
  const screenLocked = sourceless || busy || screenPending || titlePending
  const screenEdited = Object.keys(screenPatch(screen, screenDraft)).length > 0 || opacityDraft !== String(screenDraft.boxOpacity) || screenInputDrafted
  const screenEditBlocked = screenPending ? '화면 설정을 저장하는 중입니다' : busy ? '작업이 끝난 뒤 바꿀 수 있습니다' : titlePending ? '제목을 저장하는 중입니다' : sourceless ? '먼저 음원을 넣어 주세요.' : screenEdited ? null : '바꾼 화면 설정이 없습니다'
  const backgroundOptions: SelectOption[] = [...(song.source?.video ? [{ value: 'source', label: '원본 영상' }] : []), ...(song.background ? [{ value: 'image', label: '배경 이미지' }] : []), { value: 'solid', label: '단색' }]
  const screenPanel = () => <fieldset disabled={sourceless} className="min-w-0 space-y-3 pt-3 text-sm">
    <Select variant="box" selectSize="small" label="해상도" labelOption="sustain" aria-label="미리보기 해상도" disabled={screenLocked} value={screenDraft.resolution} options={RESOLUTION_OPTIONS} onChange={(value) => { const resolution = value === '1920x1080' ? '1920x1080' : '1280x720'; editScreen({ resolution }) }} />
    <Select variant="box" selectSize="small" label="배경" labelOption="sustain" aria-label="미리보기 배경" disabled={screenLocked} value={screenDraft.background} options={backgroundOptions} onChange={(value) => { if (value === 'source' || value === 'image' || value === 'solid') editScreen({ background: value }) }} />
    {song.background && <p className="break-all">{song.background.original_name}</p>}
    <div className="flex gap-2"><Button size="small" variant="secondary" appearance="outlined" disabled={screenLocked} onClick={() => void changeBackground(false)}>{song.background ? '배경 이미지 바꾸기' : '배경 이미지 고르기'}</Button>{song.background && <IconAction label="배경 이미지 지우기" icon="trash" disabled={screenLocked} onClick={() => void changeBackground(true)} />}</div>
    <label className="flex items-center gap-2"><Checkbox.Line size={20} disabled={screenLocked} checked={screenDraft.box} onChange={(event) => editScreen({ box: event.target.checked })} />자막 박스</label>
    <LockTip fill reason={visualizerLock}><VisualizerPicker label="비주얼라이저" square={visualizer.square} wide={visualizer.wide} style={screenDraft.visualizerStyle ?? 'smooth'} disabled={!hasNotes(song) || screenLocked} onSquare={(squareView) => editScreen({ squareView })} onWide={(wideView) => editScreen({ wideView })} onStyle={(visualizerStyle) => editScreen({ visualizerStyle })} /></LockTip>
    <LockTip fill reason={boxLock}>
      <Select variant="box" selectSize="small" label="박스 색" labelOption="sustain" disabled={Boolean(boxLock) || screenLocked} value={screenDraft.boxTone} options={BOX_TONE_OPTIONS} onChange={(tone) => { if (tone === 'dark' || tone === 'light' || tone === 'auto') editScreen({ boxTone: tone }) }} />
      <label className="flex items-center gap-2">박스 불투명도<BoxOpacityInput value={opacityDraft} disabled={Boolean(boxLock) || screenLocked} onDraft={setOpacityDraft} onCommit={(value) => { const number = Number(value); if (value.trim() && Number.isInteger(number) && number >= 10 && number <= 100) { setOpacityDraft(String(number)); editScreen({ boxOpacity: number }) } else setOpacityDraft(String(screenDraftNow.current.boxOpacity)) }} /> %</label>
    </LockTip>
    <LockTip fill reason={song.has_ruby ? null : '이 곡 가사에 루비가 없습니다'}><label className="flex items-center gap-2"><Checkbox.Line size={20} aria-label="루비 표시" disabled={!song.has_ruby || screenLocked} checked={Boolean(song.has_ruby && screenDraft.ruby)} onChange={(event) => editScreen({ ruby: event.target.checked })} />루비 표시</label></LockTip>
    <label className="flex items-center gap-2"><Checkbox.Line size={20} aria-label="곡 정보 카드" disabled={screenLocked} checked={Boolean(screenDraft.titleCard)} onChange={(event) => editScreen({ titleCard: event.target.checked ? { seconds: 5 } : null })} />곡 정보 카드</label>
    <label className="flex items-center gap-2">카드 길이<SecondsInput label="곡 정보 카드 길이" editKey="title-card-seconds" onInputDraft={markDraft} onInvalid={markInvalid} value={screenDraft.titleCard?.seconds ?? 5} min={2} max={15} disabled={!screenDraft.titleCard || screenLocked} onCommit={(seconds) => { editScreen({ titleCard: { seconds } }); return true }} /> 초</label>
    <label className="flex items-center gap-2"><Checkbox.Line size={20} aria-label="카운트다운" disabled={screenLocked} checked={Boolean(screenDraft.countdown)} onChange={(event) => editScreen({ countdown: event.target.checked ? { min_gap: 5 } : null })} />카운트다운</label>
    <label className="flex items-center gap-2">앞 공백<SecondsInput label="카운트다운 앞 공백" editKey="countdown-gap" onInputDraft={markDraft} onInvalid={markInvalid} value={screenDraft.countdown?.min_gap ?? 5} min={3} max={60} disabled={!screenDraft.countdown || screenLocked} onCommit={(min_gap) => { editScreen({ countdown: { min_gap } }); return true }} /> 초 이상</label>
    {screenError && <p role="alert" className="text-rose-700">{screenError}</p>}
    <div className="sticky -bottom-4 z-20 flex justify-end gap-2 border-t border-slate-200 bg-surface py-3">
      <LockTip reason={screenEditBlocked}><Button size="small" variant="secondary" appearance="outlined" disabled={screenEditBlocked !== null} onClick={revertScreen}>되돌리기</Button></LockTip>
      <LockTip reason={screenEditBlocked}><Button size="small" disabled={screenEditBlocked !== null} onClick={applyScreen}>적용</Button></LockTip>
    </div>
  </fieldset>
  const inspector = <aside ref={drawerRef} tabIndex={-1} role={drawerMode ? 'dialog' : undefined} aria-modal={drawerMode ? true : undefined} aria-label="편집기 설정" className={drawerMode ? 'fixed inset-y-0 right-0 z-30 flex w-[min(360px,90vw)] flex-col overflow-hidden border-l border-slate-200 bg-surface px-4 pt-4 shadow-xl' : 'flex shrink-0 flex-col overflow-hidden border-l border-slate-200 bg-surface px-4 pt-4'} style={drawerMode ? undefined : { width: inspectorWidth }}>
    {drawerMode && <Button size="small" variant="secondary" appearance="outlined" onClick={() => { setDrawer(false); settingsButton.current?.focus() }}>설정 닫기</Button>}
    <Tabs aria-label="인스펙터" className={INSPECTOR_TABS_CLASS_NAME} value={tab} onValueChange={setTab} keepMounted items={[{ value: 'block', label: '블록', content: <PanelBoundary message="블록 설정을 표시하지 못했습니다.">{blockPanel}</PanelBoundary> }, { value: 'lyrics', label: '가사', content: <PanelBoundary message="가사 설정을 표시하지 못했습니다.">{lyricsPanel}</PanelBoundary> }, { value: 'screen', label: '화면', content: <PanelBoundary message="화면 설정을 표시하지 못했습니다.">{() => <div className="relative min-h-full">{screenPanel()}{applying && <ScreenApplying />}</div>}</PanelBoundary> }]} />
  </aside>
  const monitor = (shown: PracticePlayback, fill = false) => <PanelBoundary message="미리보기를 표시하지 못했습니다."><Monitor api={api} song={song} settings={screen} draft={draftUpdates(drafts)} {...shown} reloadKey={JSON.stringify([reloadKey, song.guide_playback_revision ?? null])} backgroundRevision={backgroundRevision} fontCache={fontCache} fill={fill} proxyFailed={song.preview_video !== 'ready' && (proxyFailureCycle === workCycle || Boolean(!song.job && song.last_proxy_job && (song.last_proxy_job.status === 'failed' || song.last_proxy_job.status === 'cancelled')))} onRetryProxy={() => { if (onStartProxy) { proxyAttempted.current = true; retryAfterWork.current = false; void onStartProxy().then((started) => { if (proxyCycle.current === workCycle) setProxyFailureCycle(started ? null : workCycle) }) } }} /></PanelBoundary>
  const modeSwitch = <ModeSwitch mode={practicing ? 'practice' : 'edit'} lock={practiceLocked} onChange={(next) => void changeMode(next)} />
  return <>{dialog}{visible && practicing && <PanelBoundary message="연습 화면을 표시하지 못했습니다." className="stage fixed inset-0 z-40 bg-brand-950 text-white" action={<Button type="button" size="small" variant="secondary" appearance="outlined" onClick={() => void changeMode('edit')}>편집으로 돌아가기</Button>}><PracticeScreen api={api} song={song} lines={lines} keysEnabled={!modalOpen} modeSwitch={modeSwitch} rootRef={practiceRoot} pauseRef={practicePause} onBack={() => void back()} renderMonitor={(shown) => monitor(shown, true)} /></PanelBoundary>}<div ref={editorRoot} tabIndex={-1} role="region" aria-label="편집" hidden={!visible || practicing} className="fixed inset-0 z-40 flex min-h-0 flex-col bg-slate-100 text-slate-900 outline-none">
    <header ref={headerRef} className="shrink-0 border-b border-slate-200 bg-surface px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
      <IconAction label="시작 화면" icon="back" disabled={pending || Boolean(sourceEntry?.pending)} onClick={() => void back()} /><HeaderText aria-label="곡 제목" value={song.title} className="max-w-48 font-bold" containerProps={{ className: 'w-48' }} editing={titleEditing} onEditingChange={editTitle} onDraftChange={(draft) => { setTitle(draft); setTitleError(null) }} onCommit={(value) => trackWrite(saveTitle(value))} />
      <HeaderText aria-label="가수" value={song.artist ?? ''} placeholder="가수 추가" maxLength={200} className="max-w-40 text-sm" containerProps={{ className: 'w-40' }} editing={artistEditing} onEditingChange={editArtist} onDraftChange={(draft) => { setArtist(draft); setTitleError(null) }} onCommit={(value) => trackWrite(saveArtist(value))} />
      <EditorStatus song={song} project={project} />
      {jobProgress}
      {sourceEntry && <Button size="small" disabled={sourceEntry.pending} onClick={sourceEntry.onOpen}><Icon name="upload" size={16} aria-hidden="true" />{sourceEntry.pending ? '음원을 넣는 중…' : '음원 넣기'}</Button>}
      {(onOpenMake || sourceless) && <Button size="small" variant={unmade && !sourceless ? 'primary' : 'secondary'} appearance={unmade && !sourceless ? 'filled' : 'outlined'} disabled={sourceless || busy || screenPending || titlePending} onClick={() => void openAction('make')}>{makeLabel}</Button>}
      <div className="ml-auto flex items-center gap-2">
        {!practicing && modeSwitch}
        <IconAction label="실행 취소" icon="undo" quiet keyshortcuts={undoKeys} description={undoLabel} disabled={!history.size.past || pending} reason={pending ? '저장하는 중입니다' : !history.size.past ? '되돌릴 수정이 없습니다' : null} onClick={() => step('undo')} />
        <IconAction label="다시 실행" icon="redo" quiet keyshortcuts={redoKeys} description={redoLabel} disabled={!history.size.future || pending} reason={pending ? '저장하는 중입니다' : !history.size.future ? '다시 실행할 수정이 없습니다' : null} onClick={() => step('redo')} />
        <IconAction label="초기화" icon="reset" danger filled disabled={!dirty || pending} reason={pending ? '저장하는 중입니다' : !dirty ? '되돌릴 수정이 없습니다' : null} description="저장 전 상태로 되돌립니다" onClick={discard} />
        {(onOpenExport || sourceless) && <IconAction label="내보내기" icon="export" showLabel disabled={sourceless || mixer.guideSaving || screenPending || titlePending || (busy && song.job?.kind !== 'export') || Boolean(exportDisabledReason(song))} reason={sourceless ? '먼저 음원을 넣어 주세요.' : mixer.guideSaving || screenPending || titlePending ? '설정을 저장하는 중입니다.' : busy && song.job?.kind !== 'export' ? '작업이 끝난 뒤 내보낼 수 있습니다.' : exportDisabledReason(song)} onClick={() => void openAction('export')} />}
        <IconAction label="저장" icon="save" primary showLabel keyshortcuts={saveKeys} disabled={saveBlocked !== null} reason={saveBlocked} description={saveLabel} onClick={() => { if (onSaveProject) onSaveProject(); else void save() }} />
        {drawerMode && <Button ref={settingsButton} size="small" variant="secondary" appearance="outlined" aria-expanded={drawer} onClick={() => { if (drawer) { setDrawer(false); settingsButton.current?.focus() } else setDrawer(true) }}>설정</Button>}
      </div>
      </div>
      <div aria-label="편집기 상태" className="ui-scrollbar flex h-8 items-center gap-2 overflow-x-auto overflow-y-hidden whitespace-nowrap text-xs">
        {error && <span role="alert" className="text-rose-700">{error}</span>}{titleError && <span role="alert" className="text-rose-700">{titleError}</span>}{jobError && <span role="alert" className="text-rose-700">{jobError}</span>}
        {firstProblem && <div className="flex min-w-0 flex-1 items-center gap-1" role="status"><TruncatedText text={`문제 ${problems.length}개 · ${problemBlockExists ? `${firstProblem.index + 1}번째 블록: ` : ''}${firstProblem.message}`} />{problemBlockExists && <Button size="small" variant="secondary" appearance="outlined" onClick={() => choose(firstProblem.index)}>문제 블록으로 이동</Button>}</div>}
      </div>
    </header>
    <div className={`relative flex min-h-0 ${monitorFits ? 'flex-1' : 'shrink-0'}`}>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {monitorFits && <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2">
          {song.status.separation !== 'ready' ? <MonitorPlaceholder busy={song.job?.kind === 'make'} /> : visible && !practicing && monitor({ semitones: mixer.playKey, audio: mixerClock, playing, position })}
        </div>}
        <div ref={controlsRef} aria-label="재생 컨트롤" className="flex shrink-0 flex-wrap items-center gap-2 px-3 pb-1 text-sm"><IconAction label={playing && !repeating ? '일시 정지' : '곡 전체 재생'} icon={playing && !repeating ? 'pause' : 'play'} primary keyshortcuts={playing && repeating ? undefined : 'Space'} description={PLAYBACK_KEYS_HINT} disabled={!playable} reason={playLock} onClick={() => void mixer.playAll()} /><IconAction label="블록 반복" icon="repeat" pressed={repeating} description={repeating ? '선택한 블록을 반복하는 중입니다. 누르면 멈춥니다.' : '선택한 블록만 계속 반복해서 재생합니다.'} disabled={!block || !playable} reason={playLock ?? (block ? null : '먼저 블록을 선택해 주세요.')} onClick={() => void mixer.repeat()} /><span className="shrink-0 tabular-nums">{formatTime(position)} / {formatTime(duration)}</span><SeekBar position={position} duration={duration} onBegin={() => mixer.beginScrub()} onMove={(time) => { mixer.scrubTo(time); setReveal((value) => value + 1) }} onEnd={(time) => { void mixer.endScrub(time); setReveal((value) => value + 1) }} /></div>
        <div ref={mixerRef}><PanelBoundary message="믹서를 표시하지 못했습니다." onCrash={() => setKeyOpen(false)}><Mixer mixer={mixer} song={song} compact={shortHeight} position={position} duration={duration} keyOpen={keyOpen && visible} onKeyOpenChange={setKeyOpen} /></PanelBoundary></div>
        <audio src={sourceless ? undefined : api.audioUrl(song.id, 'mix')} preload="metadata" onLoadedMetadata={(event) => setSourceDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)} />
      </div>
      {!drawerMode && <PanelSeparator orientation="vertical" label="인스펙터 폭 조절" value={inspectorWidth} min={INSPECTOR_MIN} max={inspectorLimit} className="inset-y-0" style={{ right: inspectorWidth - 4 }} onPreview={setInspectorDrag} onCommit={(value) => saveLayout({ inspectorWidth: value })} onReset={() => { setInspectorDrag(null); saveLayout({ inspectorWidth: undefined }) }} />}
      {!drawerMode && inspector}{drawerMode && drawer && inspector}
    </div>
    <div ref={timelineRef} className={`relative flex min-h-0 flex-col ${monitorFits ? 'shrink-0' : 'ui-scrollbar flex-1 overflow-x-hidden overflow-y-auto'}`}>
      {monitorFits && activeWaveform && <PanelSeparator orientation="horizontal" label="타임라인 높이 조절" value={detailHeight ?? timelineDefault(windowHeight, shortHeight)} min={detailMin} max={detailMax} className="inset-x-0 -top-1" onPreview={setTimelineDrag} onCommit={(value) => saveLayout({ timelineHeight: value })} onReset={() => { setTimelineDrag(null); saveLayout({ timelineHeight: undefined }) }} />}
      <PanelBoundary message="타임라인을 표시하지 못했습니다.">{activeWaveform ? <Timeline key={activeWaveform.duration} api={api} songId={song.id} waveform={activeWaveform} mutes={laneMutes(mixer)} blocks={blocks} selected={selected} selectionVersion={selectionVersion} editable={!pending} busy={busy} emptyState={emptyState} resetIndices={resetIndices} drafts={drafts} compact={shortHeight ? 'short' : 'normal'} fill={!monitorFits} problems={problems} pitch={pitch} position={position} playing={playing && !repeating} detailHeight={detailHeight} reveal={reveal} snap={layout.snap ?? true} stopped={!playing} onSnapChange={(snap) => saveLayout({ snap })} onSelect={choose} onChange={update} onSeek={(time) => mixer.seek(time)} onAddLyrics={() => void openLyrics()} onShowLyrics={() => { setTab('lyrics'); if (drawerMode) setDrawer(true) }} /> : <TimelinePlaceholder mutes={laneMutes(mixer)} compact={shortHeight ? 'short' : 'normal'} fill={!monitorFits} detailHeight={detailHeight} wave={song.status.separation !== 'ready' ? song.job?.kind === 'make' ? 'loading' : 'idle' : waveStatus === 'error' ? 'error' : 'loading'} />}</PanelBoundary>
    </div>
    <Modal isOpen={lyricsOpen && visible} onClose={() => void closeLyrics()} title="가사 편집" widthPx={960} footer={<div className="flex justify-between gap-2 border-t border-slate-200 px-5 py-4"><Button variant="secondary" appearance="outlined" onClick={() => void closeLyrics()}>닫기</Button><div ref={setLyricsActions} className="flex gap-2" /></div>}>
      <div className="space-y-5 px-5 pb-5">
      {jobError && <p role="alert" className="rounded bg-rose-50 p-3 text-sm text-rose-700">{jobError}</p>}
      <PanelBoundary message="가사 편집기를 표시하지 못했습니다." onCrash={() => setLyricsDraft(CLEAN_LYRICS_DRAFT)}>{lyricsOpen && <LyricsEditor api={api} song={song} busy={busy} visible={lyricsOpen && visible} onSaved={(value) => { history.replace({ timing: {} }); setProblems([]); onSaved(value) }} onMake={async () => { if (await onMake()) setLyricsOpen(false) }} onDraftChange={(next: LyricsDraftStatus) => setLyricsDraft((previous) => sameLyricsDraft(previous, next) ? previous : next)} onSubmittingChange={setLyricsSubmitting} actionsTarget={lyricsActions} />}</PanelBoundary>
      </div>
    </Modal>
  </div></>
}
