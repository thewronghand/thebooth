import { Button, Modal, Tabs } from '@thewrong/ui'
import { useCallback, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useConfirm } from '@/components/useConfirm'
import { AlignmentNotice } from '@/features/songs/AlignmentNotice'
import { BoxOpacityInput } from '@/features/songs/BoxOpacityInput'
import { Spinner } from '@/components/Spinner'
import { useRunningCloseToast } from '@/components/runningCloseToast'
import { CLEAN_LYRICS_DRAFT, LyricsEditor, lyricsUnsaved, sameLyricsDraft, type LyricsDraftStatus } from '@/features/songs/LyricsEditor'
import { IconAction } from '@/features/songs/IconAction'
import { exportDisabledReason, lyricsStatus } from '@/features/songs/songLogic'
import { ApiError, errorMessage, type AlignmentIssues, type Api, type ScreenSettingsPatch, type Song, type TimingBlock, type TimingProblem, type Waveform } from '@/lib/api'
import { formatTime, parseTime } from './timeFormat'
import { characterRange, draftUpdates, resizeBlockExactly, sameSlotIssues, type Drafts } from './timelineLogic'
import { Timeline } from './Timeline'
import { Monitor } from './Monitor'
import { initialMonitorSettings } from './monitorSettings'
import { SubtitleFontCache } from './subtitleRenderer'
import { Mixer } from './Mixer'
import { useMixer } from './useMixer'
import { SeekBar } from './SeekBar'
import type { LeaveDecision, LeaveGuardRegistration, LeaveReason, RegisterLeaveGuard } from './leaveGuards'
import { ProjectFileLabel, type ProjectStatus } from './projectSave'
import { PanelSeparator } from './PanelSeparator'
import { clamp, INSPECTOR_DEFAULT, INSPECTOR_MIN, inspectorMax, layoutStorage, readLayout, timelineDefault, timelineMax, timelineMin, writeLayout, type PanelLayout } from './panelLayout'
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
  /** 내보내기 창이 떠 있으면 뒤의 편집기 단축키를 끈다. */
  exportOpen?: boolean
  initialIndex: number | null
  reloadKey: string | null
  jobProgress: ReactNode
  jobError?: string | null
  alignmentFailure?: AlignmentIssues | null
  onBack: () => void
  onSaved: (song: Song) => void
  onChanged: () => void
  onMake: () => Promise<boolean>
  onStartProxy?: () => Promise<boolean>
  onOpenMake?: () => void
  onOpenExport?: () => void
  focusLyricsToken?: number
  /** 만들기 Modal의 맛보기가 편집기 재생 위치를 읽고 믹서를 멈추는 통로. */
  registerTasteBridge?: (bridge: TasteBridge) => () => void
  /**
   * 편집기를 떠나기 전 확인 체인에 저장 안 한 타이밍 확인을 등록한다. 등록하면 "← 시작 화면"은 확인 없이 onBack을 부르고
   * 확인은 체인(App의 떠나기 요청)이 한다. 등록하지 않으면 예전처럼 이 화면이 직접 확인한다.
   */
  registerLeaveGuard?: RegisterLeaveGuard
  /** .booth 저장 상태. 제목 옆에 •(저장 안 된 변경)와 파일 이름을 보인다. */
  project?: ProjectStatus
}

export interface TasteBridge { position: number; duration: number; pause: () => void }

const statusLabel = { none: '없음', ready: '완료', stale: '다시 필요' } as const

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

const HISTORY_LIMIT = 200
const MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent)
const undoKeys = MAC ? 'Meta+Z' : 'Control+Z'
const redoKeys = MAC ? 'Meta+Shift+Z' : 'Control+Y Control+Shift+Z'
const undoLabel = MAC ? '⌘Z' : 'Ctrl+Z'
const redoLabel = MAC ? '⇧⌘Z' : 'Ctrl+Y'

/** 실행 취소 단축키. 글자 입력 칸에서는 그 칸의 기본 동작에 맡긴다. */
export function historyKey(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>, mac: boolean): 'undo' | 'redo' | null {
  if (event.altKey || !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return null
  const key = event.key.toLowerCase()
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo'
  return !mac && key === 'y' && !event.shiftKey ? 'redo' : null
}
function typingTarget(target: EventTarget | null): boolean {
  const element = target as { tagName?: unknown; isContentEditable?: unknown } | null
  return Boolean(element && (element.isContentEditable === true || (typeof element.tagName === 'string' && ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName))))
}

/** 입력란이 반영 전 값(원래 값과 다른 draft)을 들고 있는지 알린다. 언마운트하면 false로 돌린다. */
type DraftReporter = (key: string, draft: string | null) => void
type InvalidReporter = (key: string, invalid: boolean) => void
/**
 * 입력란 상태를 편집기에 알린다.
 * - editing: 반영 전 초안이 있는지(렌더 후 effect로 알림 → unsaved).
 * - invalid: 커밋(blur)에 실패해 초안이 남았는지. 떠나기 체인 settle이 blur 직후 바로 읽어야 하므로 커밋 안에서 동기로 알린다.
 * 언마운트되면 둘 다 false로 알린다.
 */
function useEditingReport(editKey: string | undefined, onDraft: DraftReporter | undefined, onInvalid: InvalidReporter | undefined): { draft: (draft: string | null) => void; invalid: (invalid: boolean) => void } {
  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => { if (editKey) { onDraft?.(editKey, null); onInvalid?.(editKey, false) } })
  }, [editKey, onDraft, onInvalid])
  return {
    draft: (draft) => { if (editKey) onDraft?.(editKey, draft) },
    invalid: (invalid) => { if (editKey) onInvalid?.(editKey, invalid) }
  }
}

function TimeInput({ label, value, disabled, onCommit, editKey, onInputDraft, onInvalid }: { label: string; value: number; disabled: boolean; onCommit: (value: number) => boolean; editKey?: string; onInputDraft?: DraftReporter; onInvalid?: InvalidReporter }) {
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
  // 고쳐 쓰는 중이면 실패(invalid) 알림을 내린다. 다시 blur(커밋)할 때 판정한다. 화면의 오류 문구는 그대로 둔다.
  return <label className="block text-sm font-semibold">{label}<input aria-label={label} aria-invalid={Boolean(error)} disabled={disabled} className="mt-1 w-full rounded border border-slate-300 px-2 py-1 font-normal" value={text ?? formatTime(value)} onChange={(event) => { setText(event.target.value); reportInvalid(false) }} onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} />{error && <span className="block text-xs text-rose-700">{error === 'format' ? '시각을 분:초 또는 초 형식으로 입력해 주세요.' : '곡 범위 안에서 글자마다 20ms 이상이어야 합니다.'}</span>}</label>
}

function SecondsInput({ label, value, min, max, disabled, onCommit, editKey, onInputDraft, onInvalid }: { label: string; value: number; min: number; max: number; disabled: boolean; onCommit: (value: number) => boolean; editKey?: string; onInputDraft?: DraftReporter; onInvalid?: InvalidReporter }) {
  const [draft, setDraftState] = useState<string | null>(null)
  const report = useEditingReport(editKey, onInputDraft, onInvalid)
  const reportInvalid = report.invalid
  const setDraft = (next: string | null) => { setDraftState(next); report.draft(next) }
  function commit(): void {
    if (draft === null || disabled) return
    const number = Number(draft)
    // 범위 밖·형식 오류는 원래 값으로 되돌린다. 반영(onCommit)에 실패하면 초안이 남는다.
    if (draft.trim() && Number.isFinite(number) && number >= min && number <= max && !onCommit(number)) { reportInvalid(true); return }
    setDraft(null); reportInvalid(false)
  }
  return <input aria-label={label} type="number" min={min} max={max} step="0.5" disabled={disabled} className="w-20 rounded border p-1" value={draft ?? String(value)} onChange={(event) => { setDraft(event.target.value); reportInvalid(false) }} onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} />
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

export function EditorScreen({ api, song, visible, busy, makeOpen = false, exportOpen = false, initialIndex, reloadKey, jobProgress, jobError, alignmentFailure, onBack, onSaved, onChanged, onMake, onStartProxy, onOpenMake, onOpenExport, focusLyricsToken, registerTasteBridge, registerLeaveGuard, project }: Props) {
  const registration = useRef<LeaveGuardRegistration | null>(null)
  const notifyUnsaved = useCallback(() => registration.current?.changed(), [])
  const [rows, setRows] = useState<TimingBlock[]>([])
  const [waveform, setWaveform] = useState<Waveform | null>(null)
  const [drafts, setDraftState] = useState<Drafts>({})
  // 실행 취소 기록. 끌기 한 번(같은 gesture)은 한 단계로 묶는다.
  const draftsRef = useRef<Drafts>({})
  const history = useRef<{ past: Drafts[]; future: Drafts[]; gesture: string | null }>({ past: [], future: [], gesture: null })
  const [historySize, setHistorySize] = useState({ past: 0, future: 0 })
  const [selected, setSelected] = useState<number | null>(initialIndex)
  const [selectionVersion, setSelectionVersion] = useState(0)
  const [problems, setProblems] = useState<TimingProblem[]>([])
  const [tab, setTab] = useState<'block' | 'lyrics' | 'screen'>('block')
  const [screen, setScreen, screenNow] = useNotifiedState(() => initialMonitorSettings(song), notifyUnsaved)
  const [fontCache] = useState(() => new SubtitleFontCache())
  const [opacityDraft, setOpacityDraft, opacityDraftNow] = useNotifiedState(() => String(initialMonitorSettings(song).boxOpacity), notifyUnsaved)
  // 반영 전 값을 들고 있는 하위 입력란(시각·초 입력). key로 구분한다.
  const inputDrafts = useRef<Readonly<Record<string, string>>>({})
  const markDraft = useCallback<DraftReporter>((key, draft) => {
    const current = inputDrafts.current
    if ((current[key] ?? null) === draft) return
    const next = { ...current }
    if (draft === null) delete next[key]; else next[key] = draft
    inputDrafts.current = next; notifyUnsaved()
  }, [notifyUnsaved])
  // 커밋에 실패해 초안이 남은 하위 입력란(시각·초 입력). settle이 blur 직후 읽으므로 ref로 둔다.
  const invalidInputs = useRef(new Set<string>())
  const markInvalid = useCallback<InvalidReporter>((key, invalid) => { if (invalid) invalidInputs.current.add(key); else invalidInputs.current.delete(key) }, [])
  const [screenError, setScreenError] = useState<string | null>(null)
  const [screenPending, setScreenPending] = useState(false)
  const [backgroundRevision, setBackgroundRevision] = useState(0)
  const [titleEditing, setTitleEditing, titleEditingNow] = useNotifiedState(false, notifyUnsaved)
  const [titlePending, setTitlePending] = useState(false)
  const [title, setTitle, titleNow] = useNotifiedState(song.title, notifyUnsaved)
  const [titleError, setTitleError] = useState<string | null>(null)
  const titleCancelled = useRef(false)
  const titleRequest = useRef(false)
  const [artistEditing, setArtistEditing, artistEditingNow] = useNotifiedState(false, notifyUnsaved)
  const [artist, setArtist, artistNow] = useNotifiedState(song.artist ?? '', notifyUnsaved)
  const artistCancelled = useRef(false)
  const [seenFocusLyrics, setSeenFocusLyrics] = useState(0)
  const screenRequest = useRef(false)
  const [proxyFailureCycle, setProxyFailureCycle] = useState<string | null>(null)
  const [drawer, setDrawer] = useState(false)
  const [lyricsOpen, setLyricsOpen, lyricsOpenNow] = useNotifiedState(false, notifyUnsaved)
  // 가사 편집 창의 다음 동작 버튼은 모달 푸터에 둔다
  const [lyricsActions, setLyricsActions] = useState<HTMLDivElement | null>(null)
  const [lyricsSubmitting, setLyricsSubmitting] = useState(false)
  // 가사 저장 요청이 끝나거나 가사 편집이 닫히면 닫기 경고 토스트도 닫는다
  const warnCloseWhileRunning = useRunningCloseToast(lyricsOpen && lyricsSubmitting)
  const [lyricsDraft, setLyricsDraft, lyricsDraftNow] = useNotifiedState(CLEAN_LYRICS_DRAFT, notifyUnsaved)
  const lyricsDirty = lyricsUnsaved(lyricsDraft, song.has_lyrics)
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [repeating, setRepeating] = useState(false)
  const [monitorOverride, setMonitorOverride] = useState<boolean | null>(null)
  const [monitorFits, setMonitorFits] = useState(() => typeof window === 'undefined' || window.innerHeight >= 640)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [logError, setLogError] = useState<string | null>(null)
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
  const narrow = useSyncExternalStore(subscribeNarrow, narrowNow, narrowNow)
  const shortHeight = useSyncExternalStore(subscribeShortHeight, shortHeightNow, shortHeightNow)
  const monitorOpen = monitorFits && (monitorOverride ?? true)
  const drawerMode = narrow || !monitorOpen
  if (focusLyricsToken && focusLyricsToken !== seenFocusLyrics) {
    setSeenFocusLyrics(focusLyricsToken)
    setTab('lyrics'); if (drawerMode) setDrawer(true)
  }
  const dirtyCount = Object.keys(drafts).length
  const pendingWrites = useRef(new Set<Promise<boolean>>())
  const timingKey = JSON.stringify([song.id, song.lyrics_revision, song.status.alignment, reloadKey])
  const waveKey = JSON.stringify([song.id, song.status.separation])
  const timingStatus = timingLoad?.key === timingKey && timingLoad.api === api ? timingLoad.status : 'loading'
  const waveStatus = waveLoad?.key === waveKey && waveLoad.api === api ? waveLoad.status : 'loading'
  const activeWaveform = waveStatus === 'ready' ? waveform : null
  const blocks = song.has_lyrics && song.status.alignment === 'ready' && timingStatus === 'ready' ? rows.map((row) => drafts[row.index] ?? row) : []
  const resetIndices = new Set(Object.entries(drafts).filter(([, value]) => value === null).map(([index]) => Number(index)))
  const block = blocks.find((row) => row.index === selected)
  const range = block && characterRange(block)
  const localIssues = sameSlotIssues(blocks, drafts)
  const blockIssues = block ? [...problems.filter((item) => item.index === block.index), ...localIssues.filter((item) => item.index === block.index && !problems.some((server) => server.index === item.index && server.code === item.code))] : []
  const firstProblem = problems[0]
  const problemBlockExists = firstProblem ? rows.some((row) => row.index === firstProblem.index) : false
  const emptyState = !song.has_lyrics ? 'no-lyrics' : song.status.alignment !== 'ready' ? 'needs-alignment' : timingStatus === 'ready' ? 'empty' : timingStatus
  const duration = activeWaveform?.duration ?? 0
  const { audio: mixerAudio, clock: mixerClock, mixer } = useMixer({ api, song, visible, position, duration, setPosition, playing, setPlaying, repeating, setRepeating, block, onSaved })
  const windowWidth = typeof window !== 'undefined' && typeof window.innerWidth === 'number' ? window.innerWidth : 1280
  const windowHeight = typeof window !== 'undefined' && typeof window.innerHeight === 'number' ? window.innerHeight : 800
  const inspectorLimit = inspectorMax(windowWidth)
  const inspectorWidth = clamp(inspectorDrag ?? layout.inspectorWidth ?? INSPECTOR_DEFAULT, INSPECTOR_MIN, inspectorLimit)
  const detailMin = timelineMin(shortHeight)
  const detailMax = timelineRoom ?? timelineMax(windowHeight, 0, shortHeight)
  const detailChosen = timelineDrag ?? layout.timelineHeight
  // 창이 줄면 화면 값만 최대 안으로 줄이고 저장값은 그대로 둔다.
  const detailHeight = detailChosen === undefined ? undefined : clamp(detailChosen, detailMin, detailMax)

  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => cancelConfirmation())
  }, [api, song.id, song.has_lyrics, song.lyrics_revision, song.status.alignment, busy, visible, drafts, rows, selected, lyricsOpen, lyricsDirty, cancelConfirmation])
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
    if (!drawerMode || !drawer) return
    drawerRef.current?.focus()
    const escape = (event: KeyboardEvent) => {
      if (lyricsOpen || request.current) return
      if (event.key === 'Escape') { setDrawer(false); settingsButton.current?.focus(); return }
      if (event.key !== 'Tab' || !drawerRef.current) return
      const items = Array.from(drawerRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]')).filter((item) => !item.closest('[hidden]') && item.getClientRects().length > 0)
      if (!items.length) { event.preventDefault(); drawerRef.current.focus(); return }
      const current = items.indexOf(document.activeElement as HTMLElement)
      if (event.shiftKey && current <= 0) { event.preventDefault(); items[items.length - 1].focus() }
      else if (!event.shiftKey && (current < 0 || current === items.length - 1)) { event.preventDefault(); items[0].focus() }
    }
    window.addEventListener('keydown', escape)
    signal.addEventListener('abort', () => window.removeEventListener('keydown', escape))
  }, [drawerMode, drawer, lyricsOpen])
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
      const detail = timeline.querySelector<HTMLElement>('[aria-label="상세 타임라인"]')
      const overhead = timeline.getBoundingClientRect().height - (detail?.getBoundingClientRect().height ?? 0)
      // 상세 트랙을 뺀 나머지 높이. 상세 트랙은 최소값으로 쳐서 모니터가 들어가는지 보고,
      // 사용자가 키울 수 있는 최대도 같은 기준(모니터 160px + 여백 16px)으로 정한다.
      const other = header.getBoundingClientRect().height + controls.getBoundingClientRect().height + mixerElement.getBoundingClientRect().height + overhead
      setMonitorFits(window.innerHeight >= other + timelineMin(shortHeight) + 176)
      setTimelineRoom(timelineMax(window.innerHeight, other, shortHeight))
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(header); observer?.observe(controls); observer?.observe(timeline); observer?.observe(mixerElement)
    window.addEventListener('resize', measure)
    signal.addEventListener('abort', () => { observer?.disconnect(); window.removeEventListener('resize', measure) })
  }, [waveform, shortHeight])

  function saveLayout(patch: PanelLayout): void {
    const next: PanelLayout = { ...layout, ...patch }
    if (next.inspectorWidth === undefined) delete next.inspectorWidth
    if (next.timelineHeight === undefined) delete next.timelineHeight
    setLayout(next); writeLayout(layoutStorage(), next)
  }
  function choose(index: number, openInspector = true): void { setSelected(index); if (openInspector) setSelectionVersion((previous) => previous + 1); setTab('block'); if (drawerMode && openInspector) setDrawer(true) }
  /** 기록을 비우고 편집본을 바꾼다(저장·모두 되돌리기·가사 저장). */
  function setDrafts(next: Drafts): void {
    draftsRef.current = next; history.current = { past: [], future: [], gesture: null }
    setDraftState(next); setHistorySize({ past: history.current.past.length, future: history.current.future.length })
    notifyUnsaved()
  }
  function record(next: Drafts, gesture: string | null): void {
    const previous = draftsRef.current
    if (JSON.stringify(previous) === JSON.stringify(next)) return
    const state = history.current
    if (gesture === null || gesture !== state.gesture) state.past = [...state.past.slice(1 - HISTORY_LIMIT), previous]
    state.future = []; state.gesture = gesture
    draftsRef.current = next; setDraftState(next); setHistorySize({ past: history.current.past.length, future: history.current.future.length })
    setProblems([]); notifyUnsaved()
  }
  function step(direction: 'undo' | 'redo'): void {
    const state = history.current
    const source = direction === 'undo' ? state.past : state.future
    const target = source.at(-1)
    if (!target || saveRequest.current) return
    if (direction === 'undo') { state.past = state.past.slice(0, -1); state.future = [...state.future, draftsRef.current] }
    else { state.future = state.future.slice(0, -1); state.past = [...state.past, draftsRef.current] }
    state.gesture = null
    draftsRef.current = target; setDraftState(target); setHistorySize({ past: history.current.past.length, future: history.current.future.length })
    setProblems([]); notifyUnsaved()
  }
  function historyKeydown(event: KeyboardEvent): void {
    const action = historyKey(event, MAC)
    if (!action || typingTarget(event.target) || request.current) return
    event.preventDefault()
    step(action)
  }
  function update(change: TimingBlock | TimingBlock[], gesture?: string): void {
    if (saveRequest.current) return
    const next = { ...draftsRef.current }
    for (const item of Array.isArray(change) ? change : [change]) {
      const original = rows.find((row) => row.index === item.index)
      if (!original) continue
      if (JSON.stringify(original) === JSON.stringify(item)) delete next[item.index]
      else next[item.index] = item
    }
    record(next, gesture ?? null)
  }
  function resetBlock(): void {
    if (!block || saveRequest.current) return
    const next = { ...draftsRef.current }
    if (block.index in next) delete next[block.index]
    else if (block.modified) next[block.index] = null
    record(next, null)
  }
  /**
   * 떠나도 되는지 묻는다(부수효과 없음). 재생 멈춤은 체인이 모두 승인한 뒤 onLeave에서 한다.
   * 저장 안 한 타이밍과 가사 편집 창의 저장 안 한 가사를 함께 묻는다. 창 닫기·종료(close)면 "닫기"로 말한다.
   */
  async function confirmLeave(reason: LeaveReason = 'navigate'): Promise<LeaveDecision> {
    if (saveRequest.current) return { blocked: '타이밍을 저장하는 중이라 지금은 이동할 수 없어요. 저장이 끝난 뒤 다시 시도해 주세요.' }
    // 다른 확인 창이 이미 떠 있으면(request) 그 창이 화면에 보이므로 안내 없이 막는다(빈 blocked).
    // 사용자 취소(false)와 구분해야 창 닫기에서 메인 대기가 남아 다음 닫기가 네이티브 강제 닫기 확인으로 간다.
    if (request.current) return { blocked: '' }
    const timing = dirtyCount > 0
    const lyrics = lyricsOpen && lyricsDirty
    if (!timing && !lyrics) return true
    request.current = true
    try {
      const what = timing && lyrics ? '타이밍과 가사를' : timing ? '타이밍을' : '가사를'
      const close = reason === 'close'
      return await confirm({ title: '편집기 닫기', message: `저장하지 않은 ${what} 버리고 ${close ? '닫을까요?' : '이동할까요?'}`, action: close ? '버리고 닫기' : '버리고 이동' })
    } finally { request.current = false }
  }
  async function back(): Promise<void> {
    if (!visible || request.current || saveRequest.current) return
    if (registerLeaveGuard) { onBack(); return }
    if (await confirmLeave() === true) { mixer.pause(); onBack() }
  }
  async function openAction(action: 'make' | 'export'): Promise<void> {
    if (!visible || mixer.guideSaving || screenRequest.current || titleRequest.current || (busy && !(action === 'export' && song.job?.kind === 'export')) || request.current || saveRequest.current) return
    request.current = true
    try {
      if (dirtyCount && !await confirm(action === 'export' ? { title: '내보내기', message: '저장하지 않은 타이밍은 내보내기에 반영되지 않습니다. 계속할까요?', action: '계속' } : { title: '다시 만들기', message: '저장하지 않은 타이밍이 있습니다. 다시 만들기를 열까요?', action: '열기' })) return
      if (action === 'export') onOpenExport?.(); else onOpenMake?.()
    } finally { request.current = false }
  }
  /**
   * onBlur로 시작한 설정 저장(제목·가수·화면 설정)을 기록한다. .booth 저장 직전 flush가 이 저장이 끝날 때까지 기다린다.
   * 값은 반영했거나 반영할 것이 없으면 true, 반영하지 못했으면 false.
   */
  function trackWrite(write: Promise<boolean>): Promise<boolean> {
    pendingWrites.current.add(write)
    void write.finally(() => { pendingWrites.current.delete(write) })
    return write
  }
  /**
   * 진행 중인 onBlur 쓰기(제목·가수·화면 설정)가 끝나고 그 응답(onSaved → 곡 상태)이 반영될 때까지 기다린다.
   * 떠나기 체인 시작(settle)과 .booth 저장 직전(flushForProjectSave)이 같이 쓴다. 모두 반영했으면(또는 쓸 것이 없으면) true.
   * 응답이 상태에 반영된 뒤 진행해야 떠나기 확인이 바뀐 저장 상태(dirty)를 보고 묻는다.
   */
  async function settleWrites(): Promise<boolean> {
    const writes = [...pendingWrites.current]
    if (writes.length === 0) return true
    const results = await Promise.all(writes)
    return !results.includes(false)
  }
  /**
   * 체인 settle용: 반영하지 못했으면 안내 문구. 체인이 먼저 blur했으므로 포커스 중이던 시각·초 입력란의 커밋 결과도
   * invalidInputs에 들어와 있다. 잘못 입력해 남은 초안이 있으면 떠나면 사라지므로 막는다.
   */
  async function settleForChain(): Promise<string | null> {
    const notes: string[] = []
    if (!await settleWrites()) notes.push('제목·가수·화면 설정 수정을 저장하지 못했어요.')
    if (invalidInputs.current.size > 0) notes.push('잘못 입력했거나 반영하지 못한 시각·초 값이 있어요.')
    return notes.length > 0 ? notes.join(' ') : null
  }
  async function saveTitle(): Promise<boolean> {
    if (titleCancelled.current) { titleCancelled.current = false; return true }
    const value = title.trim()
    if (!value) { setTitleError('곡 제목은 비워 둘 수 없습니다.'); return false }
    if (value === song.title) { setTitleEditing(false); setTitleError(null); return true }
    if (titleRequest.current || screenRequest.current) { setTitleError('설정 저장이 끝난 뒤 다시 시도해 주세요.'); return false }
    titleRequest.current = true; setTitlePending(true)
    try { onSaved(await api.updateSong(song.id, { title: value })); setTitleEditing(false); setTitleError(null); return true }
    catch (reason) { setTitleError(errorMessage(reason, '제목을 저장하지 못했습니다.')); return false }
    finally { titleRequest.current = false; setTitlePending(false) }
  }
  async function saveArtist(): Promise<boolean> {
    if (artistCancelled.current) { artistCancelled.current = false; return true }
    const value = artist.trim()
    if (value === (song.artist ?? '')) { setArtistEditing(false); setTitleError(null); return true }
    if (titleRequest.current || screenRequest.current) { setTitleError('설정 저장이 끝난 뒤 다시 시도해 주세요.'); return false }
    titleRequest.current = true; setTitlePending(true)
    try { onSaved(await api.updateSong(song.id, { artist: value })); setArtistEditing(false); setTitleError(null); return true }
    catch (reason) { setTitleError(errorMessage(reason, '가수를 저장하지 못했습니다.')); return false }
    finally { titleRequest.current = false; setTitlePending(false) }
  }
  function saveScreen(next: typeof screen, patch: ScreenSettingsPatch): boolean {
    if (screenRequest.current || titleRequest.current || busy) return false
    screenRequest.current = true; setScreenPending(true); setScreenError(null)
    const previous = screen
    setScreen(next)
    void trackWrite((async () => {
      try { onSaved(await api.updateSong(song.id, { export_defaults: patch })); return true }
      catch (reason) { setScreen(previous); setOpacityDraft(String(previous.boxOpacity)); setScreenError(errorMessage(reason, '화면 설정을 저장하지 못했습니다.')); return false }
      finally { screenRequest.current = false; setScreenPending(false) }
    })())
    return true
  }
  async function changeBackground(remove: boolean): Promise<void> {
    if (screenRequest.current || titleRequest.current || busy) return
    screenRequest.current = true; setScreenPending(true); setScreenError(null)
    let imageSaved = false
    try {
      const path = remove ? null : await bridge().openFile({ title: '배경 이미지 선택', filters: [{ name: '이미지', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })
      if (!remove && !path) return
      const changed = remove ? await api.deleteBackground(song.id) : await api.setBackground(song.id, path!)
      imageSaved = true
      onSaved(changed); setBackgroundRevision((value) => value + 1)
      const persisted = initialMonitorSettings(changed)
      setScreen(persisted); setOpacityDraft(String(persisted.boxOpacity))
      // 지우기 전에 고른 배경이 이미지가 아니면(원본 영상·단색) 그 선택을 그대로 둔다
      if (remove && screen.background !== 'image') return
      const background = remove ? (changed.source?.video ? 'source' : 'solid') : 'image'
      const saved = await api.updateSong(song.id, { export_defaults: { background, box: screen.box } })
      onSaved(saved); setScreen((current) => ({ ...current, background }))
    } catch (reason) { setScreenError(imageSaved ? `${remove ? '배경 이미지는 지웠지만' : '배경 이미지는 저장했지만'} 화면 설정을 저장하지 못했습니다. ${errorMessage(reason, '')}`.trim() : errorMessage(reason, remove ? '배경 이미지를 지우지 못했습니다.' : '배경 이미지를 선택하지 못했습니다.')) }
    finally { screenRequest.current = false; setScreenPending(false) }
  }
  async function discard(): Promise<void> {
    if (!dirtyCount || request.current || saveRequest.current) return
    request.current = true
    try {
      if (await confirm({ title: '모두 되돌리기', message: '저장하지 않은 타이밍을 모두 버릴까요?', action: '모두 되돌리기' })) { setDrafts({}); setProblems([]) }
    } finally { request.current = false }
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
      // 저장·정렬 시작 요청 중이면 닫아도 요청은 이어진다고 알리고 고르게 한다.
      if (lyricsSubmitting) { warnCloseWhileRunning({ label: '가사 저장하기', onClose: () => setLyricsOpen(false) }); return }
      if (lyricsDirty && !await confirm({ title: '가사 편집 닫기', message: '저장하지 않은 가사가 있습니다. 닫을까요?', action: '닫기' })) return
      setLyricsOpen(false)
    } finally { request.current = false }
  }
  /** 저장 안 한 타이밍을 저장한다. 저장했으면 true. */
  async function save(): Promise<boolean> {
    // draft는 ref로 읽는다. .booth 저장 직전 blur로 막 커밋된 시각 입력은 아직 다시 렌더되기 전일 수 있다.
    const current = draftsRef.current
    if (Object.keys(current).length === 0 || pending || busy || !visible || saveRequest.current) return false
    saveRequest.current = true
    timingSequence.current += 1
    setPending(true); setError(null)
    try {
      const result = await api.saveTimingBlocks(song.id, draftUpdates(current))
      timingSequence.current += 1
      setTimingLoad({ key: timingKey, api, status: 'ready' })
      setRows(result.blocks); setDrafts({}); setProblems(result.problems); onChanged()
      return true
    } catch (reason) {
      setProblems(reason instanceof ApiError ? reason.problems : [])
      setError(errorMessage(reason, '타이밍을 저장하지 못했습니다.'))
      return false
    } finally { saveRequest.current = false; setPending(false) }
  }
  /**
   * .booth 저장 직전: 저장 안 한 타이밍이 있으면 먼저 저장(작업 공간에 반영)한다. 반영하지 못했거나(작업 중·오류)
   * 가사 편집 창에 저장 안 한 가사가 있으면 프로젝트 파일에 들어가지 않았다고 안내할 문구를 돌려준다.
   */
  async function flushForProjectSave(): Promise<string | null> {
    const notes: string[] = []
    // 체인 flush가 먼저 입력란을 blur했다. 그 onBlur 커밋(제목·가수·화면 설정 저장)이 끝날 때까지 기다린다.
    if (!await settleWrites()) notes.push('저장하지 못한 제목·가수·화면 설정 수정은 프로젝트 파일에 들어가지 않았어요.')
    if (Object.keys(draftsRef.current).length > 0 && !await save()) notes.push('반영하지 못한 타이밍 수정은 프로젝트 파일에 들어가지 않았어요.')
    if (lyricsOpen && lyricsDirty) notes.push('저장하지 않은 가사 편집은 프로젝트 파일에 들어가지 않았어요.')
    return notes.length > 0 ? notes.join(' ') : null
  }
  // 서버에 반영하지 않은 편집이 있는지. 바뀌면 체인에 알려 App이 창 닫기·종료 가로채기에 반영한다.
  // 입력란에 타이핑만 하고 아직 반영(blur 커밋)하지 않은 값도 포함한다. 프로젝트가 저장된 상태여도 창 닫기·종료를
  // 가로채야 체인이 settle(blur 반영) → 저장 확인으로 이어져 입력이 사라지지 않는다. 창 제목 •는 바꾸지 않는다(dirty만 따름).
  function unsavedNow(): boolean {
    const currentScreen = screenNow.current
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
    return Object.keys(draftsRef.current).length > 0 || (lyricsOpenNow.current && lyricsUnsaved(lyricsDraftNow.current, song.has_lyrics)) || typing
  }
  const latest = useLatestRef({
    position,
    duration,
    playing,
    mixer,
    historyKeydown,
    ask: confirmLeave,
    pause: () => mixer.pause(),
    flush: flushForProjectSave,
    settle: settleForChain,
    unsaved: unsavedNow,
    /**
     * 지금 떠나기를 물으면 막힐 일이 남았는지(창 닫기 대기를 남겨 둔 App이 풀렸는지 본다).
     * 타이밍 저장 중·다른 확인 창이 떠 있음(confirmLeave의 blocked)과, settle이 막는 진행 중 입력란 쓰기·실패한 제목/가수 입력·
     * 잘못 입력한 시각·초 입력.
     */
    busy: () => saveRequest.current || request.current || pendingWrites.current.size > 0 || invalidInputs.current.size > 0 || ((titleEditing || artistEditing) && titleError !== null)
  })
  useAbortableEffect((signal) => {
    const registered = registerLeaveGuard?.({ ask: (reason) => latest.current.ask(reason), onLeave: () => latest.current.pause(), settle: () => latest.current.settle(), beforeSave: () => latest.current.flush(), unsaved: () => latest.current.unsaved(), busy: () => latest.current.busy() }) ?? null
    registration.current = registered
    signal.addEventListener('abort', () => { registered?.(); registration.current = null })
  }, [registerLeaveGuard, latest])
  useApplyEffect(notifyUnsaved, [notifyUnsaved, song.has_lyrics])
  useAbortableEffect((signal) => {
    const unregister = registerTasteBridge?.({
      get position() { return latest.current.position },
      get duration() { return latest.current.duration },
      pause: () => { if (latest.current.playing) latest.current.mixer.pause() }
    })
    if (unregister) signal.addEventListener('abort', unregister)
  }, [registerTasteBridge, latest])
  const historyEnabled = visible && !lyricsOpen && !makeOpen && !exportOpen
  useAbortableEffect((signal) => {
    if (!historyEnabled) return
    const keydown = (event: KeyboardEvent) => latest.current.historyKeydown(event)
    window.addEventListener('keydown', keydown)
    signal.addEventListener('abort', () => window.removeEventListener('keydown', keydown))
  }, [historyEnabled, latest])
  async function openLog(): Promise<void> {
    if (!song.last_alignment_log) return
    try { await bridge().showAlignmentLog(song.last_alignment_log); setLogError(null) }
    catch { setLogError('정렬 기록을 열 수 없습니다.') }
  }
  const needsAttention = blocks.filter((row) => row.issue && !row.resolved)
  const nextAttention = needsAttention.find((row) => row.index > (selected ?? -1)) ?? needsAttention[0]
  const blockPanel = block && range ? <div className="space-y-3 pt-3 text-sm">
    <strong>{block.index + 1}번째 블록</strong><p className="break-words">{block.text}</p>
    <TimeInput key={`${block.index}-start`} label="줄 시작(첫 글자)" editKey="block-start" onInputDraft={markDraft} onInvalid={markInvalid} value={range[0]} disabled={pending || !activeWaveform} onCommit={(value) => { const next = resizeBlockExactly(block, value, range[1], duration); if (!next) return false; update(next); return true }} />
    <TimeInput key={`${block.index}-end`} label="줄 끝(마지막 글자)" editKey="block-end" onInputDraft={markDraft} onInvalid={markInvalid} value={range[1]} disabled={pending || !activeWaveform} onCommit={(value) => { const next = resizeBlockExactly(block, range[0], value, duration); if (!next) return false; update(next); return true }} />
    {!activeWaveform && <p role="status" className="text-slate-600">{waveStatus === 'error' ? '파형을 불러오지 못해 시각을 바꿀 수 없습니다.' : '파형을 불러오는 동안 시각을 바꿀 수 없습니다.'}</p>}
    <ul className="max-h-36 space-y-1 overflow-auto" aria-label="글자별 시각">{block.chars.map((char, index) => <li key={index}>{char.text} · {formatTime(char.start)} ~ {formatTime(char.end)}</li>)}</ul>
    <p>{block.issue && !block.resolved ? block.issue === 'failed' ? '손으로 맞춰야 함' : '확인 권장' : block.modified ? '수정됨' : '자동 타이밍'}{block.index in drafts ? drafts[block.index] === null ? ' · 자동값 복원 예정 · 저장 안 됨' : ' · 저장 안 됨' : ''}</p>
    {blockIssues.map((problem, index) => <p key={`${problem.code}-${index}`} role={problem.level === 'error' ? 'alert' : 'status'} className={problem.level === 'error' ? 'text-rose-700' : 'text-amber-700'}>{problem.message}</p>)}
    <Button size="small" variant="secondary" appearance="outlined" disabled={pending || (!(block.index in drafts) && !block.modified)} onClick={resetBlock}>이 블록 되돌리기</Button>
    <div className="flex flex-wrap gap-1"><Button size="small" variant="secondary" appearance="outlined" disabled={!blocks.some((row) => row.index === block.index - 1)} onClick={() => choose(block.index - 1)}>이전 블록</Button><Button size="small" variant="secondary" appearance="outlined" disabled={!blocks.some((row) => row.index === block.index + 1)} onClick={() => choose(block.index + 1)}>다음 블록</Button><Button size="small" variant="secondary" appearance="outlined" disabled={!nextAttention} onClick={() => { if (nextAttention) choose(nextAttention.index) }}>다음 맞춰야 할 줄</Button></div>
  </div> : <p className="pt-3 text-sm text-slate-500">타임라인에서 블록을 선택하세요.</p>
  const lyricsIssue = song.alignment_issues ?? (song.status.alignment !== 'ready' ? alignmentFailure : null)
  const lyricsPanel = <div className="space-y-3 pt-3 text-sm"><p>{lyricsStatus(song)}</p><AlignmentNotice issue={lyricsIssue} />{song.last_alignment_log && !lyricsIssue?.log_path && <Button size="small" variant="secondary" appearance="outlined" onClick={() => void openLog()}>정렬 기록 열기</Button>}{logError && <p role="alert">{logError}</p>}<Button size="small" disabled={busy} onClick={() => void openLyrics()}>가사 편집</Button><h3 className="font-semibold">맞춰야 할 줄</h3>{needsAttention.length ? <ul className="space-y-1">{needsAttention.map((row) => <li key={row.index}><button type="button" className="text-left text-indigo-700 underline" onClick={() => choose(row.index)}>{row.index + 1}. {row.text}</button></li>)}</ul> : <p className="text-slate-500">맞춰야 할 줄이 없습니다.</p>}</div>
  const screenPanel = <div className="space-y-3 pt-3 text-sm">
    <label className="block">해상도 <select aria-label="미리보기 해상도" disabled={busy || screenPending || titlePending} value={screen.resolution} onChange={(event) => { const resolution = event.target.value === '1920x1080' ? '1920x1080' : '1280x720'; void saveScreen({ ...screen, resolution }, { resolution }) }} className="w-full rounded border p-1"><option value="1280x720">1280×720</option><option value="1920x1080">1920×1080</option></select></label>
    <label className="block">배경 <select aria-label="미리보기 배경" disabled={busy || screenPending || titlePending} value={screen.background} onChange={(event) => { const value = event.target.value; if (value === 'source' || value === 'image' || value === 'solid') void saveScreen({ ...screen, background: value }, { background: value, box: screen.box }) }} className="w-full rounded border p-1">{song.source?.video && <option value="source">원본 영상</option>}{song.background && <option value="image">배경 이미지</option>}<option value="solid">단색</option></select></label>
    {song.background && <p className="break-all">{song.background.original_name}</p>}
    <div className="flex gap-2"><Button size="small" variant="secondary" appearance="outlined" disabled={busy || screenPending || titlePending} onClick={() => void changeBackground(false)}>{song.background ? '배경 이미지 바꾸기' : '배경 이미지 고르기'}</Button>{song.background && <IconAction label="배경 이미지 지우기" icon="trash" disabled={busy || screenPending || titlePending} onClick={() => void changeBackground(true)} />}</div>
    <label className="flex items-center gap-2"><input type="checkbox" disabled={busy || screenPending || titlePending} checked={screen.box} onChange={(event) => { const box = event.target.checked; void saveScreen({ ...screen, box }, { box }) }} />자막 박스</label>
    <label className="block">박스 불투명도 <BoxOpacityInput value={opacityDraft} disabled={!screen.box || busy || screenPending || titlePending} onDraft={setOpacityDraft} onCommit={(value) => { const number = Number(value); if (value.trim() && Number.isInteger(number) && number >= 10 && number <= 100) { setOpacityDraft(String(number)); void saveScreen({ ...screen, boxOpacity: number }, { box_opacity: number }) } else setOpacityDraft(String(screen.boxOpacity)) }} /> %</label>
    <label className="flex items-center gap-2"><input type="checkbox" aria-label="루비 표시" disabled={!song.has_ruby || busy || screenPending || titlePending} checked={Boolean(song.has_ruby && screen.ruby)} onChange={(event) => { const ruby = event.target.checked; void saveScreen({ ...screen, ruby }, { ruby }) }} />루비 표시</label>
    {!song.has_ruby && <p className="text-slate-500">이 곡 가사에 루비가 없습니다</p>}
    <label className="flex items-center gap-2"><input type="checkbox" aria-label="곡 정보 카드" disabled={busy || screenPending || titlePending} checked={Boolean(screen.titleCard)} onChange={(event) => { const titleCard = event.target.checked ? { seconds: 5 } : null; void saveScreen({ ...screen, titleCard }, { title_card: titleCard }) }} />곡 정보 카드</label>
    <label className="block">카드 길이 <SecondsInput label="곡 정보 카드 길이" editKey="title-card-seconds" onInputDraft={markDraft} onInvalid={markInvalid} value={screen.titleCard?.seconds ?? 5} min={2} max={15} disabled={!screen.titleCard || busy || screenPending || titlePending} onCommit={(seconds) => { const titleCard = { seconds }; return saveScreen({ ...screen, titleCard }, { title_card: titleCard }) }} /> 초</label>
    <label className="flex items-center gap-2"><input type="checkbox" aria-label="카운트다운" disabled={busy || screenPending || titlePending} checked={Boolean(screen.countdown)} onChange={(event) => { const countdown = event.target.checked ? { min_gap: 5 } : null; void saveScreen({ ...screen, countdown }, { countdown }) }} />카운트다운</label>
    <label className="block">앞 공백 <SecondsInput label="카운트다운 앞 공백" editKey="countdown-gap" onInputDraft={markDraft} onInvalid={markInvalid} value={screen.countdown?.min_gap ?? 5} min={3} max={60} disabled={!screen.countdown || busy || screenPending || titlePending} onCommit={(min_gap) => { const countdown = { min_gap }; return saveScreen({ ...screen, countdown }, { countdown }) }} /> 초 이상</label>
    {screenError && <p role="alert" className="text-rose-700">{screenError}</p>}
  </div>
  const inspector = <aside ref={drawerRef} tabIndex={-1} role={drawerMode ? 'dialog' : undefined} aria-modal={drawerMode ? true : undefined} aria-label="편집기 설정" className={drawerMode ? 'fixed inset-y-0 right-0 z-30 w-[min(360px,90vw)] overflow-y-auto border-l bg-white p-4 shadow-xl' : 'shrink-0 overflow-y-auto border-l bg-white p-4'} style={drawerMode ? undefined : { width: inspectorWidth }}>
    {drawerMode && <Button size="small" variant="secondary" appearance="outlined" onClick={() => { setDrawer(false); settingsButton.current?.focus() }}>설정 닫기</Button>}
    <Tabs aria-label="인스펙터" value={tab} onValueChange={setTab} keepMounted items={[{ value: 'block', label: '블록', content: blockPanel }, { value: 'lyrics', label: '가사', content: lyricsPanel }, { value: 'screen', label: '화면', content: screenPanel }]} />
  </aside>
  return <div hidden={!visible} className="fixed inset-0 z-40 flex min-h-0 flex-col bg-slate-100 text-slate-900">
    {dialog}
    <header ref={headerRef} className="shrink-0 border-b bg-white px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
      <Button size="small" variant="secondary" appearance="outlined" disabled={pending} onClick={() => void back()}>← 시작 화면</Button>{titleEditing ? <input aria-label="곡 제목" autoFocus className="w-48 rounded border px-2 py-1" value={title} onChange={(event) => { setTitle(event.target.value); setTitleError(null) }} onBlur={() => void trackWrite(saveTitle())} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } else if (event.key === 'Escape') { titleCancelled.current = true; setTitle(song.title); setTitleEditing(false); setTitleError(null) } }} /> : <button type="button" aria-label={`곡 제목: ${song.title}, 수정`} className="max-w-48 truncate font-bold" title="곡 제목 수정" onClick={() => { titleCancelled.current = false; setTitle(song.title); setTitleEditing(true) }}>{song.title}</button>}
      {artistEditing ? <input aria-label="가수" autoFocus maxLength={200} className="w-40 rounded border px-2 py-1" value={artist} onChange={(event) => { setArtist(event.target.value); setTitleError(null) }} onBlur={() => void trackWrite(saveArtist())} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } else if (event.key === 'Escape') { artistCancelled.current = true; setArtist(song.artist ?? ''); setArtistEditing(false); setTitleError(null) } }} /> : <button type="button" aria-label={`가수: ${song.artist || '없음'}, 수정`} className="max-w-40 truncate text-sm" title="가수 수정" onClick={() => { artistCancelled.current = false; setArtist(song.artist ?? ''); setArtistEditing(true) }}>{song.artist || '가수 추가'}</button>}
      {project && <ProjectFileLabel status={project} />}
      <span className="text-xs text-slate-600">분리 {statusLabel[song.status.separation]} · 음표 {statusLabel[song.status.notes]} · 정렬 {statusLabel[song.status.alignment]}</span>
      {jobProgress}
      {onOpenMake && <Button size="small" variant="secondary" appearance="outlined" disabled={busy || screenPending || titlePending} onClick={() => void openAction('make')}>다시 만들기</Button>}
      {onOpenExport && <IconAction label="내보내기" icon="export" disabled={mixer.guideSaving || screenPending || titlePending || (busy && song.job?.kind !== 'export') || Boolean(exportDisabledReason(song))} reason={mixer.guideSaving || screenPending || titlePending ? '설정을 저장하는 중입니다.' : busy && song.job?.kind !== 'export' ? '작업이 끝난 뒤 내보낼 수 있습니다.' : exportDisabledReason(song)} onClick={() => void openAction('export')} />}
      <span className="text-xs">저장 안 한 블록 {dirtyCount}개</span>
      <Button size="small" disabled={!dirtyCount || busy || pending} onClick={() => void save()}>저장</Button>
      <Button size="small" variant="secondary" appearance="outlined" disabled={!dirtyCount || pending} onClick={() => void discard()}>모두 되돌리기</Button>
      <Button size="small" variant="secondary" appearance="outlined" aria-keyshortcuts={undoKeys} title={`실행 취소 (${undoLabel})`} disabled={!historySize.past || pending} onClick={() => step('undo')}>실행 취소</Button>
      <Button size="small" variant="secondary" appearance="outlined" aria-keyshortcuts={redoKeys} title={`다시 실행 (${redoLabel})`} disabled={!historySize.future || pending} onClick={() => step('redo')}>다시 실행</Button>
      {drawerMode && <Button ref={settingsButton} size="small" variant="secondary" appearance="outlined" aria-expanded={drawer} onClick={() => { if (drawer) { setDrawer(false); settingsButton.current?.focus() } else setDrawer(true) }}>설정</Button>}
      </div>
      <div aria-label="편집기 상태" className="flex h-8 items-center gap-2 overflow-x-auto whitespace-nowrap text-xs">
        {busy && <span className="text-slate-600">작업 중에는 저장할 수 없습니다.</span>}{error && <span role="alert" className="text-rose-700">{error}</span>}{titleError && <span role="alert" className="text-rose-700">{titleError}</span>}{jobError && <span role="alert" className="text-rose-700">{jobError}</span>}
        {firstProblem && <div className="flex min-w-0 flex-1 items-center gap-1" role="status"><span className="truncate" title={firstProblem.message}>{`문제 ${problems.length}개 · ${problemBlockExists ? `${firstProblem.index + 1}번째 블록: ` : ''}${firstProblem.message}`}</span>{problemBlockExists && <Button size="small" variant="secondary" appearance="outlined" onClick={() => choose(firstProblem.index)}>문제 블록으로 이동</Button>}</div>}
      </div>
    </header>
    <div className={`relative flex min-h-0 ${monitorOpen ? 'flex-1' : 'shrink-0'}`}>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {monitorOpen && <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2">
          {song.status.separation !== 'ready' ? <p className="flex items-center gap-2 text-sm text-slate-500">{song.job?.kind === 'make' ? <><Spinner />만드는 중이에요. 보컬 분리가 끝나면 여기에 미리보기가 보입니다.</> : '만들면 여기에 미리보기가 보입니다.'}</p> : visible && <Monitor api={api} song={song} settings={screen} draft={draftUpdates(drafts)} audio={mixerClock} playing={playing} position={position} reloadKey={reloadKey} backgroundRevision={backgroundRevision} fontCache={fontCache} proxyFailed={song.preview_video !== 'ready' && (proxyFailureCycle === workCycle || Boolean(!song.job && song.last_proxy_job && (song.last_proxy_job.status === 'failed' || song.last_proxy_job.status === 'cancelled')))} onRetryProxy={() => { if (onStartProxy) { proxyAttempted.current = true; retryAfterWork.current = false; void onStartProxy().then((started) => { if (proxyCycle.current === workCycle) setProxyFailureCycle(started ? null : workCycle) }) } }} />}
        </div>}
        <div ref={controlsRef} aria-label="재생 컨트롤" className="flex shrink-0 flex-wrap items-center gap-2 px-3 pb-1 text-sm"><Button size="small" variant="secondary" appearance="outlined" disabled={!monitorOpen && !monitorFits} onClick={() => { setDrawer(false); setMonitorOverride(!monitorOpen) }}>{monitorOpen ? '모니터 접기' : '모니터 펼치기'}</Button>{!monitorOpen && !monitorFits && <span className="text-xs text-slate-600">공간이 부족해 펼칠 수 없습니다.</span>}<Button size="small" disabled={mixer.mode === 'mix' && (mixer.load !== 'ready' || mixer.reduction === null)} onClick={() => void mixer.playAll()}>{playing && !repeating ? '⏸ 일시 정지' : '▶ 곡 전체 재생'}</Button><Button size="small" variant="secondary" appearance="outlined" disabled={!block || (mixer.mode === 'mix' && (mixer.load !== 'ready' || mixer.reduction === null))} aria-pressed={repeating} onClick={() => void mixer.repeat()}>{repeating ? '블록 반복 중지' : '블록 반복'}</Button><span>{formatTime(position)} / {formatTime(duration)}</span><SeekBar position={position} duration={duration} onBegin={() => mixer.beginScrub()} onMove={(time) => { mixer.scrubTo(time); setReveal((value) => value + 1) }} onEnd={(time) => { void mixer.endScrub(time); setReveal((value) => value + 1) }} /></div>
        <div ref={mixerRef}><Mixer mixer={mixer} song={song} compact={shortHeight} position={position} duration={duration} /></div>
        <audio ref={mixerAudio} src={api.audioUrl(song.id, 'mix')} preload="metadata" onPlay={() => mixer.audioPlay()} onPause={() => mixer.audioPause()} onEnded={() => mixer.audioEnd()} onTimeUpdate={(event) => mixer.audioTime(event.currentTarget.currentTime)} />
      </div>
      {!drawerMode && <PanelSeparator orientation="vertical" label="인스펙터 폭 조절" value={inspectorWidth} min={INSPECTOR_MIN} max={inspectorLimit} className="inset-y-0" style={{ right: inspectorWidth - 4 }} onPreview={setInspectorDrag} onCommit={(value) => saveLayout({ inspectorWidth: value })} onReset={() => { setInspectorDrag(null); saveLayout({ inspectorWidth: undefined }) }} />}
      {!drawerMode && inspector}{drawerMode && drawer && inspector}
    </div>
    <div ref={timelineRef} className={`relative flex min-h-0 flex-col ${monitorOpen ? 'shrink-0' : 'flex-1'}`}>
      {monitorOpen && activeWaveform && <PanelSeparator orientation="horizontal" label="타임라인 높이 조절" value={detailHeight ?? timelineDefault(windowHeight, shortHeight)} min={detailMin} max={detailMax} className="inset-x-0 -top-1" onPreview={setTimelineDrag} onCommit={(value) => saveLayout({ timelineHeight: value })} onReset={() => { setTimelineDrag(null); saveLayout({ timelineHeight: undefined }) }} />}
      {activeWaveform ? <Timeline key={activeWaveform.duration} api={api} songId={song.id} waveform={activeWaveform} blocks={blocks} selected={selected} selectionVersion={selectionVersion} editable={!pending} busy={busy} emptyState={emptyState} resetIndices={resetIndices} drafts={drafts} compact={shortHeight ? 'short' : 'normal'} fill={!monitorOpen} problems={problems} position={position} playing={playing && !repeating} detailHeight={detailHeight} reveal={reveal} onSelect={choose} onChange={update} onSeek={(time) => mixer.seek(time)} onAddLyrics={() => void openLyrics()} onShowLyrics={() => { setTab('lyrics'); if (drawerMode) setDrawer(true) }} /> : <section aria-label="타임라인" className="flex shrink-0 items-center gap-2 bg-white p-4 text-sm" role="status">{song.status.separation !== 'ready' ? song.job?.kind === 'make' ? <><Spinner />만드는 중이에요. 끝나면 여기에 파형이 보입니다.</> : '만들면 여기에 파형이 보입니다.' : waveStatus === 'error' ? '파형을 불러오지 못했습니다.' : <><Spinner />파형을 불러오는 중…</>}</section>}
    </div>
    <Modal isOpen={lyricsOpen && visible} onClose={() => void closeLyrics()} title="가사 편집" widthPx={960} footer={<div className="flex justify-between gap-2 border-t border-slate-200 px-5 py-4"><Button variant="secondary" appearance="outlined" onClick={() => void closeLyrics()}>닫기</Button><div ref={setLyricsActions} className="flex gap-2" /></div>}>
      {/* 본문 아래 여백: 맨 아래로 스크롤해도 마지막 카드 테두리가 푸터 선에 붙어 두 줄로 보이지 않게 */}
      <div className="space-y-5 px-5 pb-5">
      {jobError && <p role="alert" className="rounded bg-rose-50 p-3 text-sm text-rose-700">{jobError}</p>}
      {lyricsOpen && <LyricsEditor api={api} song={song} busy={busy} visible={lyricsOpen && visible} onSaved={(value) => { setDrafts({}); setProblems([]); onSaved(value) }} onMake={async () => { if (await onMake()) setLyricsOpen(false) }} onDraftChange={(next: LyricsDraftStatus) => setLyricsDraft((previous) => sameLyricsDraft(previous, next) ? previous : next)} onSubmittingChange={setLyricsSubmitting} actionsTarget={lyricsActions} />}
      </div>
    </Modal>
  </div>
}
