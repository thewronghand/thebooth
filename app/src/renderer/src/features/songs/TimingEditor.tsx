import { Button, Select } from '@thewrong/ui'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useConfirm } from '@/components/useConfirm'
import { errorMessage, type Api, type TimedCharacter, type TimingBlock, type Waveform } from '@/lib/api'
import { moveBoundary } from './lyricsEditorLogic'

interface Props { api: Api; songId: string; busy: boolean; visible: boolean; onChanged: () => void }

// 블록(수 초) 단위로 확대해 보므로 곡 전체를 서버 최대치로 촘촘하게 요약한다(4분 곡 기준 초당 약 40칸)
const WAVEFORM_POINTS = 10000

export function TimingEditor({ api, songId, busy, visible, onChanged }: Props) {
  const [rows, setRows] = useState<TimingBlock[] | null>(null)
  const [waveform, setWaveform] = useState<Waveform | null>(null)
  const [index, setIndex] = useState(0)
  const [chars, setChars] = useState<TimedCharacter[]>([])
  const [kind, setKind] = useState<'mix' | 'vocals'>('mix')
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const timeline = useRef<HTMLDivElement>(null)
  const choosing = useRef(false)
  const { confirm, cancel: cancelConfirmation, dialog } = useConfirm()

  useEffect(() => { cancelConfirmation() }, [api, rows, chars, pending, busy, visible, cancelConfirmation])
  const block = rows?.[index]
  const dirty = Boolean(block && JSON.stringify(chars) !== JSON.stringify(block.chars))

  useEffect(() => {
    let active = true
    void Promise.all([api.getTiming(songId), api.getWaveform(songId, WAVEFORM_POINTS)]).then(([timing, wave]) => {
      if (!active) return
      setRows(timing.blocks); setChars(timing.blocks[0]?.chars ?? []); setWaveform(wave)
    }).catch((reason: unknown) => { if (active) setError(errorMessage(reason, '타이밍을 불러오지 못했습니다.')) })
    return () => { active = false }
  }, [api, songId])

  useEffect(() => {
    if (!playing) return
    let frame = 0
    const tick = () => {
      const player = audio.current
      if (player) {
        setPosition(player.currentTime)
        if (block && player.currentTime >= block.hide) { player.pause(); setPlaying(false); return }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, block])

  async function choose(next: number): Promise<void> {
    if (!rows || pending || !visible || choosing.current || next < 0 || next >= rows.length || next === index || (dirty && busy)) return
    choosing.current = true
    try {
      if (dirty && !await confirm({ title: '타이밍 버리기', message: '저장하지 않은 타이밍을 버리고 다른 블록으로 이동할까요?', action: '버리고 이동' })) return
      audio.current?.pause(); setPlaying(false); setIndex(next); setChars(rows[next].chars); setPosition(rows[next].show); setError(null)
    } finally { choosing.current = false }
  }
  async function store(reset: boolean): Promise<void> {
    if (!block || pending) return
    setPending(true); setError(null)
    try {
      const result = reset ? await api.resetTiming(songId, block.index) : await api.saveTiming(songId, block.index, chars.map((char) => [char.start, char.end]))
      setRows(result.blocks); setChars(result.blocks[index].chars); onChanged()
    } catch (reason) { setError(errorMessage(reason, reset ? '타이밍을 되돌리지 못했습니다.' : '타이밍을 저장하지 못했습니다.')) }
    finally { setPending(false) }
  }
  async function play(): Promise<void> {
    if (!block || !audio.current) return
    if (playing) { audio.current.pause(); setPlaying(false); return }
    try { audio.current.currentTime = block.show; setPosition(block.show); await audio.current.play(); setPlaying(true) }
    catch { setError('오디오를 재생하지 못했습니다.') }
  }
  function move(event: PointerEvent<HTMLButtonElement>, charIndex: number, edge: 'start' | 'end'): void {
    if (!block || !timeline.current) return
    const rect = timeline.current.getBoundingClientRect()
    if (!rect.width) return
    const time = block.show + (event.clientX - rect.left) / rect.width * (block.hide - block.show)
    setChars((previous) => moveBoundary(previous, charIndex, edge, time, block.show, block.hide))
  }

  if (!rows || !waveform || !block) return <p className="text-sm text-slate-600" role={error ? 'alert' : undefined}>{error ?? '타이밍을 불러오는 중…'}</p>
  const span = block.hide - block.show
  const percent = (time: number) => Math.max(0, Math.min(100, (time - block.show) / span * 100))
  const lines = waveform.values.map((value, i) => ({ value, time: i / waveform.points * waveform.duration })).filter(({ time }) => time >= block.show && time <= block.hide)
  return <div className="space-y-4">
    {dialog}
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    <div className="flex flex-wrap items-center gap-2"><Button size="small" variant="secondary" appearance="outlined" disabled={index === 0 || pending} onClick={() => void choose(index - 1)}>이전 블록</Button><strong>{index + 1} / {rows.length}</strong><Button size="small" variant="secondary" appearance="outlined" disabled={index === rows.length - 1 || pending} onClick={() => void choose(index + 1)}>다음 블록</Button></div>
    <div className="max-h-32 overflow-auto rounded-lg bg-slate-50 p-2" aria-label="블록 목록">{rows.map((row, i) => <button key={`${row.key}-${row.occurrence}`} type="button" disabled={pending} aria-current={i === index ? 'true' : undefined} className={`mr-2 mb-2 rounded-md px-2 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-50 ${i === index ? 'bg-indigo-700 text-white' : 'bg-white text-slate-700'}`} onClick={() => void choose(i)}>{i + 1}. {row.text}{row.modified ? ' · 수정됨' : ''}</button>)}</div>
    <p className="text-sm text-slate-600">경계선을 끌거나 선택한 뒤 ←/→ 키로 50ms, Shift와 함께 10ms씩 움직입니다.</p>
    <div ref={timeline} className="relative h-40 overflow-visible rounded-lg border border-slate-200 bg-slate-50" aria-label="보컬 파형과 글자 타이밍">
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="absolute inset-x-0 top-10 h-16 w-full" aria-hidden="true">{lines.map(({ value, time }, i) => <line key={i} x1={percent(time) * 10} x2={percent(time) * 10} y1={50 - value[1] * 45} y2={50 - value[0] * 45} stroke="#94a3b8" strokeWidth="1" />)}</svg>
      {chars.map((char, i) => <div key={i} className="absolute top-28 h-8 border border-indigo-300 bg-indigo-50 text-center text-sm" style={{ left: `${percent(char.start)}%`, width: `${percent(char.end) - percent(char.start)}%` }}><span className="overflow-hidden whitespace-nowrap">{char.text}</span>{(['start', 'end'] as const).map((edge) => <button key={edge} type="button" aria-label={`${i + 1}번째 글자 ${edge === 'start' ? '시작' : '끝'} 경계`} title="끌거나 방향키로 이동" className={`absolute -top-2 h-12 w-3 touch-none cursor-ew-resize rounded bg-indigo-500/70 focus:outline-2 focus:outline-indigo-900 ${edge === 'start' ? '-left-1.5' : '-right-1.5'}`} onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); move(event, i, edge) }} onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event, i, edge) }} onKeyDown={(event) => { if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return; event.preventDefault(); const delta = (event.shiftKey ? 0.01 : 0.05) * (event.key === 'ArrowLeft' ? -1 : 1); setChars((previous) => moveBoundary(previous, i, edge, previous[i][edge] + delta, block.show, block.hide)) }} />)}</div>)}
      <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-rose-500" style={{ left: `${percent(position)}%` }} />
    </div>
    <div className="flex justify-between text-xs text-slate-500"><span>{block.show.toFixed(2)}초</span><span>{block.hide.toFixed(2)}초</span></div>
    <div className="flex flex-wrap items-end gap-3"><div className="w-40"><label htmlFor="timing-audio" className="text-sm font-semibold">재생 음원</label><Select id="timing-audio" variant="box" selectSize="small" value={kind} options={[{ value: 'mix', label: '원곡' }, { value: 'vocals', label: '보컬' }]} onChange={(value) => { audio.current?.pause(); setPlaying(false); if (value === 'mix' || value === 'vocals') setKind(value) }} /></div><Button size="small" onClick={() => void play()}>{playing ? '일시 정지' : '이 블록 재생'}</Button><span className="text-sm text-slate-500">{position.toFixed(2)}초</span></div>
    <audio ref={audio} src={api.audioUrl(songId, kind)} preload="metadata" onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
    <div className="rounded-xl bg-slate-900 p-4 text-center text-2xl font-bold" aria-label="채움 미리보기">{chars.map((char, i) => {
      const filled = Math.max(0, Math.min(100, (position - char.start) / Math.max(char.end - char.start, 0.001) * 100))
      return <span key={i} style={{ backgroundImage: `linear-gradient(to right, #38bdf8 ${filled}%, #fff ${filled}%)`, backgroundClip: 'text', color: 'transparent' }}>{char.text}</span>
    })}</div>
    <p className="text-xs text-slate-500">발음 줄은 수정된 원문 타이밍을 자동으로 따라갑니다.</p>
    <div className="flex flex-wrap gap-2"><Button size="small" variant="secondary" appearance="outlined" disabled={busy || pending || (!block.modified && !dirty)} onClick={() => void store(true)}>이 블록 되돌리기</Button><Button size="small" disabled={busy || pending || !dirty} onClick={() => void store(false)}>저장</Button></div>
  </div>
}
