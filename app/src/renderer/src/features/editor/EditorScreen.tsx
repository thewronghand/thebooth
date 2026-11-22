import { Button, Modal, Tabs } from '@thewrong/ui'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useConfirm } from '@/components/useConfirm'
import { AlignmentNotice } from '@/features/songs/AlignmentNotice'
import { BoxOpacityInput } from '@/features/songs/BoxOpacityInput'
import { LyricsEditor } from '@/features/songs/LyricsEditor'
import { lyricsStatus } from '@/features/songs/songLogic'
import { ApiError, errorMessage, type Api, type Song, type TimingBlock, type TimingProblem, type Waveform } from '@/lib/api'
import { formatTime, parseTime } from './timeFormat'
import { characterRange, draftUpdates, resizeBlock, sameSlotIssues, type Drafts } from './timelineLogic'
import { Timeline } from './Timeline'
import { Monitor } from './Monitor'
import { initialMonitorSettings } from './monitorSettings'
import { SubtitleFontCache } from './subtitleRenderer'

interface Props {
  api: Api
  song: Song
  visible: boolean
  busy: boolean
  initialIndex: number | null
  reloadKey: string | null
  jobProgress: ReactNode
  jobError?: string | null
  onBack: () => void
  onSaved: (song: Song) => void
  onChanged: () => void
  onMake: () => Promise<boolean>
  onStartProxy?: () => Promise<boolean>
}

const statusLabel = { none: '없음', ready: '완료', stale: '다시 필요' } as const

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && (typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 1099px)').matches : window.innerWidth < 1100))
  useEffect(() => {
    if (typeof window.matchMedia === 'function') {
      const query = window.matchMedia('(max-width: 1099px)')
      const update = () => setNarrow(query.matches)
      update(); query.addEventListener('change', update)
      return () => query.removeEventListener('change', update)
    }
    const update = () => setNarrow(window.innerWidth < 1100)
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return narrow
}

function useShortHeight(): boolean {
  const [short, setShort] = useState(() => typeof window !== 'undefined' && window.innerHeight < 640)
  useEffect(() => {
    const update = () => setShort(window.innerHeight < 640)
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return short
}

function TimeInput({ label, value, disabled, onCommit }: { label: string; value: number; disabled: boolean; onCommit: (value: number) => boolean }) {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<'format' | 'range' | null>(null)
  function commit(): void {
    if (text === null) return
    const parsed = parseTime(text)
    if (parsed === null) { setError('format'); return }
    if (!onCommit(parsed)) { setError('range'); return }
    setText(null); setError(null)
  }
  return <label className="block text-sm font-semibold">{label}<input aria-label={label} aria-invalid={Boolean(error)} disabled={disabled} className="mt-1 w-full rounded border border-slate-300 px-2 py-1 font-normal" value={text ?? formatTime(value)} onChange={(event) => setText(event.target.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} />{error && <span className="block text-xs text-rose-700">{error === 'format' ? '시각을 분:초 또는 초 형식으로 입력해 주세요.' : '곡 범위 안에서 글자마다 20ms 이상이어야 합니다.'}</span>}</label>
}

export function EditorScreen({ api, song, visible, busy, initialIndex, reloadKey, jobProgress, jobError, onBack, onSaved, onChanged, onMake, onStartProxy }: Props) {
  const [rows, setRows] = useState<TimingBlock[]>([])
  const [waveform, setWaveform] = useState<Waveform | null>(null)
  const [drafts, setDrafts] = useState<Drafts>({})
  const [selected, setSelected] = useState<number | null>(initialIndex)
  const [selectionVersion, setSelectionVersion] = useState(0)
  const [problems, setProblems] = useState<TimingProblem[]>([])
  const [tab, setTab] = useState<'block' | 'lyrics' | 'screen'>('block')
  const [screen, setScreen] = useState(() => initialMonitorSettings(song))
  const [fontCache] = useState(() => new SubtitleFontCache())
  const [opacityDraft, setOpacityDraft] = useState(() => String(initialMonitorSettings(song).boxOpacity))
  const [proxyStartFailed, setProxyStartFailed] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [lyricsOpen, setLyricsOpen] = useState(false)
  const [lyricsDirty, setLyricsDirty] = useState(false)
  const [kind, setKind] = useState<'mix' | 'vocals'>('mix')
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
  const audio = useRef<HTMLAudioElement>(null)
  const drawerRef = useRef<HTMLElement>(null)
  const settingsButton = useRef<HTMLButtonElement>(null)
  const resume = useRef<{ position: number; playing: boolean } | null>(null)
  const request = useRef(false)
  const saveRequest = useRef(false)
  const timingSequence = useRef(0)
  const headerRef = useRef<HTMLElement>(null)
  const controlsRef = useRef<HTMLDivElement>(null)
  const timelineRef = useRef<HTMLDivElement>(null)
  const proxyAttempted = useRef(false)
  const { confirm, cancel: cancelConfirmation, dialog } = useConfirm()
  const narrow = useNarrow()
  const shortHeight = useShortHeight()
  const monitorOpen = monitorFits && (monitorOverride ?? true)
  const drawerMode = narrow || !monitorOpen
  const dirtyCount = Object.keys(drafts).length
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

  useEffect(() => { cancelConfirmation() }, [api, song.id, song.has_lyrics, song.lyrics_revision, song.status.alignment, busy, visible, drafts, rows, selected, lyricsOpen, lyricsDirty, cancelConfirmation])
  useEffect(() => { if (!visible) audio.current?.pause() }, [visible])
  useEffect(() => {
    if (!visible || !song.source.video || song.preview_video === 'ready' || proxyAttempted.current || !onStartProxy) return
    if (song.job) { if (song.job.kind === 'proxy') proxyAttempted.current = true; return }
    if (song.last_proxy_job?.status === 'failed') return
    proxyAttempted.current = true
    void onStartProxy().then((started) => setProxyStartFailed(!started))
  }, [visible, song.source.video, song.preview_video, song.job, song.last_proxy_job, onStartProxy])
  useEffect(() => {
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
    return () => window.removeEventListener('keydown', escape)
  }, [drawerMode, drawer, lyricsOpen])
  useEffect(() => {
    let active = true
    void api.getWaveform(song.id, 10000).then((wave) => { if (active) { setWaveform(wave); setWaveLoad({ key: waveKey, api, status: 'ready' }) } }).catch((reason: unknown) => { if (active) { setWaveLoad({ key: waveKey, api, status: 'error' }); setError(errorMessage(reason, '파형을 불러오지 못했습니다.')) } })
    return () => { active = false }
  }, [api, song.id, waveKey])
  useEffect(() => {
    const sequence = ++timingSequence.current
    if (busy || !song.has_lyrics || song.status.alignment !== 'ready') return
    void api.getEditorTiming(song.id).then((result) => {
      if (timingSequence.current !== sequence) return
      setRows(result.blocks)
      setSelected((previous) => previous !== null && result.blocks.some((row) => row.index === previous) ? previous : result.blocks[0]?.index ?? null)
      setTimingLoad({ key: timingKey, api, status: 'ready' })
      setError(null)
    }).catch((reason: unknown) => { if (timingSequence.current === sequence) { setTimingLoad({ key: timingKey, api, status: 'error' }); setError(errorMessage(reason, '타이밍을 불러오지 못했습니다.')) } })
    return () => { if (timingSequence.current === sequence) timingSequence.current += 1 }
  }, [api, song.id, song.has_lyrics, song.status.alignment, busy, timingKey])
  useEffect(() => {
    const header = headerRef.current; const controls = controlsRef.current; const timeline = timelineRef.current
    if (!header || !controls || !timeline) return
    const measure = () => {
      const detail = timeline.querySelector<HTMLElement>('[aria-label="상세 타임라인"]')
      const overhead = timeline.getBoundingClientRect().height - (detail?.getBoundingClientRect().height ?? 0)
      const required = header.getBoundingClientRect().height + controls.getBoundingClientRect().height + overhead + (shortHeight ? 80 : 112) + 176
      setMonitorFits(window.innerHeight >= required)
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(header); observer?.observe(controls); observer?.observe(timeline)
    window.addEventListener('resize', measure)
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure) }
  }, [waveform, shortHeight])
  useEffect(() => {
    if (!playing || !visible) return
    let frame = 0
    const tick = () => {
      const player = audio.current
      if (player) {
        if (repeating && block && player.currentTime >= block.hide) player.currentTime = block.show
        setPosition(player.currentTime)
      }
      if (!document.hidden) frame = window.requestAnimationFrame(tick)
    }
    const visibility = () => { window.cancelAnimationFrame(frame); if (!document.hidden) frame = window.requestAnimationFrame(tick) }
    if (!document.hidden) frame = window.requestAnimationFrame(tick)
    document.addEventListener('visibilitychange', visibility)
    return () => { window.cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', visibility) }
  }, [playing, repeating, block, visible])

  function choose(index: number, openInspector = true): void { setSelected(index); if (openInspector) setSelectionVersion((previous) => previous + 1); setTab('block'); if (drawerMode && openInspector) setDrawer(true) }
  function update(next: TimingBlock): void {
    if (saveRequest.current) return
    const original = rows.find((row) => row.index === next.index)
    if (!original) return
    setDrafts((previous) => {
      const result = { ...previous }
      if (JSON.stringify(original) === JSON.stringify(next)) delete result[next.index]
      else result[next.index] = next
      return result
    })
    setProblems([])
  }
  function resetBlock(): void {
    if (!block || saveRequest.current) return
    setDrafts((previous) => {
      const next = { ...previous }
      if (block.index in previous) delete next[block.index]
      else if (block.modified) next[block.index] = null
      return next
    })
    setProblems([])
  }
  async function back(): Promise<void> {
    if (!visible || request.current || saveRequest.current) return
    request.current = true
    try {
      if (dirtyCount && !await confirm({ title: '편집기 닫기', message: '저장하지 않은 타이밍을 버리고 곡 상세로 돌아갈까요?', action: '버리고 이동' })) return
      audio.current?.pause(); onBack()
    } finally { request.current = false }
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
      setLyricsDirty(false); setLyricsOpen(true)
    } finally { request.current = false }
  }
  async function closeLyrics(): Promise<void> {
    if (request.current) return
    request.current = true
    try {
      if (lyricsDirty && !await confirm({ title: '가사 편집 닫기', message: '저장하지 않은 가사가 있습니다. 닫을까요?', action: '닫기' })) return
      setLyricsOpen(false)
    } finally { request.current = false }
  }
  async function save(): Promise<void> {
    if (!dirtyCount || pending || busy || !visible || saveRequest.current) return
    saveRequest.current = true
    timingSequence.current += 1
    setPending(true); setError(null)
    try {
      const result = await api.saveTimingBlocks(song.id, draftUpdates(drafts))
      timingSequence.current += 1
      setTimingLoad({ key: timingKey, api, status: 'ready' })
      setRows(result.blocks); setDrafts({}); setProblems(result.problems); onChanged()
    } catch (reason) {
      setProblems(reason instanceof ApiError ? reason.problems : [])
      setError(errorMessage(reason, '타이밍을 저장하지 못했습니다.'))
    } finally { saveRequest.current = false; setPending(false) }
  }
  async function playAll(): Promise<void> {
    const player = audio.current
    if (!player) return
    setRepeating(false)
    if (playing && !repeating) { player.pause(); return }
    try { await player.play() } catch { setError('오디오를 재생하지 못했습니다.') }
  }
  async function repeat(): Promise<void> {
    const player = audio.current
    if (!player || !block) return
    if (repeating) { setRepeating(false); player.pause(); return }
    player.currentTime = block.show; setPosition(block.show); setRepeating(true)
    try { await player.play() } catch { setRepeating(false); setError('오디오를 재생하지 못했습니다.') }
  }
  function selectAudio(next: 'mix' | 'vocals'): void {
    if (next === kind) return
    const player = audio.current
    resume.current = { position: player?.currentTime ?? position, playing }
    player?.pause(); setKind(next)
  }
  function seek(time: number): void { if (audio.current) audio.current.currentTime = time; setPosition(time) }
  async function openLog(): Promise<void> {
    if (!song.last_alignment_log) return
    try { await window.thebooth.showAlignmentLog(song.last_alignment_log); setLogError(null) }
    catch { setLogError('정렬 기록을 열 수 없습니다.') }
  }
  const needsAttention = blocks.filter((row) => row.issue && !row.resolved)
  const nextAttention = needsAttention.find((row) => row.index > (selected ?? -1)) ?? needsAttention[0]
  const blockPanel = block && range ? <div className="space-y-3 pt-3 text-sm">
    <strong>{block.index + 1}번째 블록</strong><p className="break-words">{block.text}</p>
    <TimeInput key={`${block.index}-start`} label="줄 시작(첫 글자)" value={range[0]} disabled={pending || !activeWaveform} onCommit={(value) => { const next = resizeBlock(block, value, range[1], duration); if (next === block && value !== range[0]) return false; update(next); return true }} />
    <TimeInput key={`${block.index}-end`} label="줄 끝(마지막 글자)" value={range[1]} disabled={pending || !activeWaveform} onCommit={(value) => { const next = resizeBlock(block, range[0], value, duration); if (next === block && value !== range[1]) return false; update(next); return true }} />
    {!activeWaveform && <p role="status" className="text-slate-600">{waveStatus === 'error' ? '파형을 불러오지 못해 시각을 바꿀 수 없습니다.' : '파형을 불러오는 동안 시각을 바꿀 수 없습니다.'}</p>}
    <ul className="max-h-36 space-y-1 overflow-auto" aria-label="글자별 시각">{block.chars.map((char, index) => <li key={index}>{char.text} · {formatTime(char.start)} ~ {formatTime(char.end)}</li>)}</ul>
    <p>{block.issue && !block.resolved ? block.issue === 'failed' ? '손으로 맞춰야 함' : '확인 권장' : block.modified ? '수정됨' : '자동 타이밍'}{block.index in drafts ? drafts[block.index] === null ? ' · 자동값 복원 예정 · 저장 안 됨' : ' · 저장 안 됨' : ''}</p>
    {blockIssues.map((problem, index) => <p key={`${problem.code}-${index}`} role={problem.level === 'error' ? 'alert' : 'status'} className={problem.level === 'error' ? 'text-rose-700' : 'text-amber-700'}>{problem.message}</p>)}
    <Button size="small" variant="secondary" appearance="outlined" disabled={pending || (!(block.index in drafts) && !block.modified)} onClick={resetBlock}>이 블록 되돌리기</Button>
    <div className="flex flex-wrap gap-1"><Button size="small" variant="secondary" appearance="outlined" disabled={!blocks.some((row) => row.index === block.index - 1)} onClick={() => choose(block.index - 1)}>이전 블록</Button><Button size="small" variant="secondary" appearance="outlined" disabled={!blocks.some((row) => row.index === block.index + 1)} onClick={() => choose(block.index + 1)}>다음 블록</Button><Button size="small" variant="secondary" appearance="outlined" disabled={!nextAttention} onClick={() => { if (nextAttention) choose(nextAttention.index) }}>다음 맞춰야 할 줄</Button></div>
  </div> : <p className="pt-3 text-sm text-slate-500">타임라인에서 블록을 선택하세요.</p>
  const lyricsPanel = <div className="space-y-3 pt-3 text-sm"><p>{lyricsStatus(song)}</p><AlignmentNotice issue={song.alignment_issues} />{song.last_alignment_log && !song.alignment_issues?.log_path && <Button size="small" variant="secondary" appearance="outlined" onClick={() => void openLog()}>정렬 기록 열기</Button>}{logError && <p role="alert">{logError}</p>}<Button size="small" disabled={busy} onClick={() => void openLyrics()}>가사 편집</Button><h3 className="font-semibold">맞춰야 할 줄</h3>{needsAttention.length ? <ul className="space-y-1">{needsAttention.map((row) => <li key={row.index}><button type="button" className="text-left text-indigo-700 underline" onClick={() => choose(row.index)}>{row.index + 1}. {row.text}</button></li>)}</ul> : <p className="text-slate-500">맞춰야 할 줄이 없습니다.</p>}</div>
  const screenPanel = <div className="space-y-3 pt-3 text-sm">
    <p>미리보기용 설정이며 저장되지 않습니다. 내보낼 때 내보내기 창에서 같은 값을 고르세요.</p>
    <label className="block">해상도 <select aria-label="미리보기 해상도" value={screen.resolution} onChange={(event) => setScreen({ ...screen, resolution: event.target.value === '1920x1080' ? '1920x1080' : '1280x720' })} className="w-full rounded border p-1"><option value="1280x720">1280×720</option><option value="1920x1080">1920×1080</option></select></label>
    <label className="block">배경 <select aria-label="미리보기 배경" value={screen.background} onChange={(event) => { const value = event.target.value; if (value === 'source' || value === 'image' || value === 'solid') setScreen({ ...screen, background: value }) }} className="w-full rounded border p-1">{song.source.video && <option value="source">원본 영상</option>}{song.background && <option value="image">배경 이미지</option>}<option value="solid">단색</option></select></label>
    <label className="flex items-center gap-2"><input type="checkbox" checked={screen.box} onChange={(event) => setScreen({ ...screen, box: event.target.checked })} />자막 박스</label>
    <label className="block">박스 불투명도 <BoxOpacityInput value={opacityDraft} disabled={!screen.box} onDraft={setOpacityDraft} onCommit={(value) => { const number = Number(value); if (value.trim() && Number.isInteger(number) && number >= 10 && number <= 100) { setScreen({ ...screen, boxOpacity: number }); setOpacityDraft(String(number)) } else setOpacityDraft(String(screen.boxOpacity)) }} /> %</label>
  </div>
  const inspector = <aside ref={drawerRef} tabIndex={-1} role={drawerMode ? 'dialog' : undefined} aria-modal={drawerMode ? true : undefined} aria-label="편집기 설정" className={drawerMode ? 'fixed inset-y-0 right-0 z-30 w-[min(360px,90vw)] overflow-y-auto border-l bg-white p-4 shadow-xl' : 'w-80 shrink-0 overflow-y-auto border-l bg-white p-4'}>
    {drawerMode && <Button size="small" variant="secondary" appearance="outlined" onClick={() => { setDrawer(false); settingsButton.current?.focus() }}>설정 닫기</Button>}
    <Tabs aria-label="인스펙터" value={tab} onValueChange={setTab} keepMounted items={[{ value: 'block', label: '블록', content: blockPanel }, { value: 'lyrics', label: '가사', content: lyricsPanel }, { value: 'screen', label: '화면', content: screenPanel }]} />
  </aside>
  return <div hidden={!visible} className="fixed inset-0 z-40 flex min-h-0 flex-col bg-slate-100 text-slate-900">
    {dialog}
    <header ref={headerRef} className="shrink-0 border-b bg-white px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
      <Button size="small" variant="secondary" appearance="outlined" disabled={pending} onClick={() => void back()}>← 곡 상세</Button><strong className="max-w-48 truncate" title={song.title}>{song.title}</strong>
      <span className="text-xs text-slate-600">분리 {statusLabel[song.status.separation]} · 음표 {statusLabel[song.status.notes]} · 정렬 {statusLabel[song.status.alignment]}</span>
      {jobProgress}
      <span className="text-xs">저장 안 한 블록 {dirtyCount}개</span>
      <Button size="small" disabled={!dirtyCount || busy || pending} onClick={() => void save()}>저장</Button>
      <Button size="small" variant="secondary" appearance="outlined" disabled={!dirtyCount || pending} onClick={() => void discard()}>모두 되돌리기</Button>
      {drawerMode && <Button ref={settingsButton} size="small" variant="secondary" appearance="outlined" aria-expanded={drawer} onClick={() => { if (drawer) { setDrawer(false); settingsButton.current?.focus() } else setDrawer(true) }}>설정</Button>}
      </div>
      <div aria-label="편집기 상태" className="flex h-8 items-center gap-2 overflow-x-auto whitespace-nowrap text-xs">
        {busy && <span className="text-slate-600">작업 중에는 저장할 수 없습니다.</span>}{error && <span role="alert" className="text-rose-700">{error}</span>}{jobError && <span role="alert" className="text-rose-700">{jobError}</span>}
        {firstProblem && <div className="flex min-w-0 flex-1 items-center gap-1" role="status"><span className="truncate" title={firstProblem.message}>{`문제 ${problems.length}개 · ${problemBlockExists ? `${firstProblem.index + 1}번째 블록: ` : ''}${firstProblem.message}`}</span>{problemBlockExists && <Button size="small" variant="secondary" appearance="outlined" onClick={() => choose(firstProblem.index)}>문제 블록으로 이동</Button>}</div>}
      </div>
    </header>
    <div className={`relative flex min-h-0 ${monitorOpen ? 'flex-1' : 'shrink-0'}`}>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {monitorOpen && <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2">
          {visible && <Monitor api={api} song={song} settings={screen} draft={draftUpdates(drafts)} audio={audio} playing={playing} position={position} reloadKey={reloadKey} fontCache={fontCache} proxyFailed={proxyStartFailed || Boolean(!song.job && song.last_proxy_job && (song.last_proxy_job.status === 'failed' || song.last_proxy_job.status === 'cancelled'))} onRetryProxy={() => { if (onStartProxy) void onStartProxy().then((started) => setProxyStartFailed(!started)) }} />}
        </div>}
        <div ref={controlsRef} aria-label="재생 컨트롤" className="flex shrink-0 flex-wrap items-center gap-2 px-3 pb-1 text-sm"><Button size="small" variant="secondary" appearance="outlined" disabled={!monitorOpen && !monitorFits} onClick={() => { setDrawer(false); setMonitorOverride(!monitorOpen) }}>{monitorOpen ? '모니터 접기' : '모니터 펼치기'}</Button>{!monitorOpen && !monitorFits && <span className="text-xs text-slate-600">공간이 부족해 펼칠 수 없습니다.</span>}<Button size="small" onClick={() => void playAll()}>{playing && !repeating ? '⏸ 일시 정지' : '▶ 곡 전체 재생'}</Button><Button size="small" variant="secondary" appearance="outlined" disabled={!block} aria-pressed={repeating} onClick={() => void repeat()}>{repeating ? '블록 반복 중지' : '블록 반복'}</Button><span>{formatTime(position)} / {formatTime(duration)}</span><label>재생 음원 <select aria-label="재생 음원" value={kind} onChange={(event) => selectAudio(event.target.value === 'vocals' ? 'vocals' : 'mix')} className="rounded border p-1"><option value="mix">원곡</option><option value="vocals">보컬</option></select></label></div>
        <audio ref={audio} src={api.audioUrl(song.id, kind)} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setRepeating(false) }} onTimeUpdate={(event) => { if (repeating && block && event.currentTarget.currentTime >= block.hide) event.currentTarget.currentTime = block.show; setPosition(event.currentTarget.currentTime) }} onLoadedMetadata={(event) => { const previous = resume.current; if (previous) { event.currentTarget.currentTime = previous.position; resume.current = null; if (previous.playing) void event.currentTarget.play().catch(() => setError('오디오를 재생하지 못했습니다.')) } }} />
      </div>
      {!drawerMode && inspector}{drawerMode && drawer && inspector}
    </div>
    <div ref={timelineRef} className={`flex min-h-0 flex-col ${monitorOpen ? 'shrink-0' : 'flex-1'}`}>
      {activeWaveform ? <Timeline key={activeWaveform.duration} api={api} songId={song.id} waveform={activeWaveform} blocks={blocks} selected={selected} selectionVersion={selectionVersion} editable={!pending} busy={busy} emptyState={emptyState} resetIndices={resetIndices} drafts={drafts} compact={shortHeight ? 'short' : 'normal'} fill={!monitorOpen} problems={problems} position={position} playing={playing && !repeating} onSelect={choose} onChange={update} onSeek={seek} onAddLyrics={() => void openLyrics()} onShowLyrics={() => { setTab('lyrics'); if (drawerMode) setDrawer(true) }} /> : <section aria-label="타임라인" className="shrink-0 bg-white p-4 text-sm" role="status">{waveStatus === 'error' ? '파형을 불러오지 못했습니다.' : '파형을 불러오는 중…'}</section>}
    </div>
    <Modal isOpen={lyricsOpen && visible} onClose={() => void closeLyrics()} title="가사 편집" widthPx={960} footer={<div className="flex justify-end border-t p-4"><Button variant="secondary" appearance="outlined" onClick={() => void closeLyrics()}>닫기</Button></div>}>
      {jobError && <p role="alert" className="rounded bg-rose-50 p-3 text-sm text-rose-700">{jobError}</p>}
      {lyricsOpen && <LyricsEditor api={api} song={song} busy={busy} visible={lyricsOpen && visible} onSaved={(value) => { setDrafts({}); setProblems([]); onSaved(value) }} onMake={async () => { if (await onMake()) setLyricsOpen(false) }} onChanged={onChanged} onDirtyChange={setLyricsDirty} showTiming={false} />}
    </Modal>
  </div>
}
