import { totalSemitones } from '@/features/songs/songLogic'
import type { Gender, Song } from '@/lib/api'
import type { TrackName } from './mixerEngine'
import type { MixerErrorKind, useMixer } from './useMixer'

interface Props { mixer: ReturnType<typeof useMixer>['mixer']; song: Song; compact: boolean; position: number; duration: number }
const names: Record<TrackName, string> = { mr: 'MR', vocals: '보컬', guide: '가이드' }
const buttonClass = 'rounded border border-slate-300 bg-white px-1 py-0.5 text-xs disabled:opacity-40 aria-pressed:bg-blue-100'

export function Mixer({ mixer, song, compact, position, duration }: Props) {
  const total = totalSemitones({ key: mixer.key, gender: mixer.gender })
  const noNotes = song.status.notes !== 'ready' || song.note_count === 0
  const previewing = mixer.preview !== 'idle'
  const atEnd = duration > 0 && position >= duration
  return <section aria-label="믹서" className="shrink-0 border-y bg-slate-50 px-2 py-1 text-xs">
    <div className={`flex items-center gap-1 ${compact ? 'flex-nowrap' : 'flex-wrap'}`}>
      {(['mr', 'vocals', 'guide'] as const).map((name) => {
        const track = mixer.controls[name]; const label = names[name]
        return <div key={name} className="flex min-w-0 items-center gap-1">
          {name === 'guide' ? <button type="button" className={buttonClass} aria-label="가이드 켜기" aria-pressed={track.enabled} disabled={noNotes || mixer.load !== 'ready' || mixer.guideLoading || previewing} title={noNotes ? '가이드에 사용할 음표가 없습니다.' : '가이드 켜기'} onClick={() => void mixer.toggleGuide()}>가이드</button> : <span className="font-semibold">{label}</span>}
          <input className={compact ? 'w-12 min-w-0' : 'w-20 min-w-0'} aria-label={`${label} 음량`} aria-valuetext={`${track.db} dB`} type="range" min={-30} max={6} step={0.5} value={track.db} disabled={mixer.load !== 'ready' || previewing} onChange={(event) => mixer.setTrack(name, { db: event.currentTarget.valueAsNumber })} onPointerUp={(event) => { if (name === 'guide') mixer.commitGuide(event.currentTarget.valueAsNumber) }} onKeyUp={(event) => { if (name === 'guide') mixer.commitGuide(event.currentTarget.valueAsNumber) }} onBlur={(event) => { if (name === 'guide') mixer.commitGuide(event.currentTarget.valueAsNumber) }} />
          {!compact && <output className="w-12">{track.db} dB</output>}
          <button type="button" className={buttonClass} aria-label={`${label} 뮤트`} aria-pressed={track.muted} disabled={mixer.load !== 'ready' || previewing} onClick={() => mixer.setTrack(name, { muted: !track.muted })}>M</button>
          <button type="button" className={buttonClass} aria-label={`${label} 솔로`} aria-pressed={track.solo} disabled={mixer.load !== 'ready' || previewing} onClick={() => mixer.setTrack(name, { solo: !track.solo })}>S</button>
        </div>
      })}
      <div className="flex items-center gap-1 whitespace-nowrap">
        <button type="button" className={buttonClass} aria-label="원곡 A/B" title="원곡과 믹스 전환" aria-pressed={mixer.mode === 'original'} onClick={() => void mixer.selectMode(mixer.mode === 'original' ? 'mix' : 'original')} disabled={mixer.mode === 'original' && (mixer.load !== 'ready' || mixer.reduction === null)}>{mixer.mode === 'original' ? '원곡' : '믹스'} A/B</button>
        <button type="button" className={buttonClass} aria-label="키 한 반음 낮추기" disabled={previewing || mixer.key <= -12} onClick={() => mixer.setKey((value) => value - 1)}>−</button>
        <output aria-label="미리듣기 키">{mixer.key > 0 ? `+${mixer.key}` : mixer.key}</output>
        <button type="button" className={buttonClass} aria-label="키 한 반음 높이기" disabled={previewing || mixer.key >= 12} onClick={() => mixer.setKey((value) => value + 1)}>+</button>
        <select aria-label="미리듣기 남녀 전환" disabled={previewing} className="min-w-0 rounded border border-slate-300 bg-white" value={mixer.gender ?? 'none'} onChange={(event) => mixer.setGender(event.currentTarget.value === 'none' ? null : event.currentTarget.value as Gender)}><option value="none">전환 없음</option><option value="m2f">남→여 +5</option><option value="f2m">여→남 −5</option></select>
        {mixer.preview === 'idle' ? <button type="button" className={buttonClass} aria-label="이 키로 20초 듣기" disabled={mixer.load !== 'ready' || mixer.reduction === null || atEnd || total === 0 || Math.abs(total) > 12} onClick={() => void mixer.hearKey()}>{compact ? '20초 듣기' : '이 키로 20초 듣기'}</button> : <button type="button" className={buttonClass} onClick={mixer.stopPreview}>멈춤</button>}
      </div>
    </div>
    <div className="flex flex-wrap gap-x-3 text-slate-600" role="status">
      <span>MR: {mixer.method === 'stems' ? '스템' : '원곡에서 보컬 빼기'}</span>
      {(song.status.separation === 'ready' || mixer.load === 'ready') && <span>{mixer.reduction === null ? mixer.errors.peak ? '내보내기 음량 계산 실패' : '내보내기 음량 계산 중' : Number(mixer.reduction.toFixed(1)) === 0 ? '내보내면 음량 감소 없음 (키 0 기준)' : `내보내면 전체 ${mixer.reduction.toFixed(1)} dB (키 0 기준)`}</span>}
      {song.status.separation !== 'ready' && mixer.load !== 'ready' && <span>만들면 믹서로 들을 수 있습니다. 원곡은 A/B로 들을 수 있습니다.</span>}
      {noNotes && <span>가이드에 사용할 음표가 없습니다.</span>}
      {(mixer.load === '1/2' || mixer.load === '2/2') && <span>믹서 준비 중 {mixer.load}</span>}
      {mixer.guideLoading && <span>가이드를 불러오는 중</span>}
      {mixer.preview === 'loading' && <span>키 미리듣기를 만드는 중</span>}
      {mixer.preview === 'playing' && <span>키 {total > 0 ? '+' : ''}{total} 미리듣기 중</span>}
      {Math.abs(total) > 12 && <span>최종 키는 −12~+12반음이어야 합니다.</span>}
      {atEnd && total !== 0 && <span>곡 끝에서는 재생 위치를 옮긴 뒤 미리 들어 주세요.</span>}
      {(Object.entries(mixer.errors) as [MixerErrorKind, string | null][]).filter(([, message]) => message !== null).map(([kind, message]) => <span key={kind} role="alert" className="text-rose-700">{message} <button type="button" className="underline" onClick={() => mixer.retry(kind)}>다시 시도</button></span>)}
    </div>
  </section>
}
