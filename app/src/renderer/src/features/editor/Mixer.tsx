import { Switch } from '@thewrong/ui'
import { MR_METHODS, totalSemitones } from '@/features/songs/songLogic'
import type { Gender, Song } from '@/lib/api'
import type { TrackName } from './mixerEngine'
import type { MixerErrorKind, useMixer } from './useMixer'

interface Props { mixer: ReturnType<typeof useMixer>['mixer']; song: Song; compact: boolean; position: number; duration: number }
const names: Record<TrackName, string> = { mr: 'MR', vocals: '보컬', guide: '가이드' }
const buttonClass = 'rounded border border-slate-300 bg-white px-1 py-0.5 text-xs disabled:opacity-40 aria-pressed:bg-blue-100'
const signed = (value: number) => value > 0 ? `+${value}` : `${value}`

export function Mixer({ mixer, song, compact, position, duration }: Props) {
  const total = totalSemitones({ key: mixer.key, gender: mixer.gender })
  const noNotes = song.status.notes !== 'ready' || song.note_count === 0
  const previewing = mixer.preview !== 'idle'
  const atEnd = duration > 0 && position >= duration
  const keyBusy = mixer.keyLoading !== null
  const keyOutOfRange = Math.abs(total) > 12
  return <section aria-label="믹서" className="shrink-0 border-y bg-slate-50 px-2 py-1 text-xs">
    <div className={`flex items-center gap-1 ${compact ? 'flex-nowrap' : 'flex-wrap'}`}>
      {(['mr', 'vocals', 'guide'] as const).map((name) => {
        const track = mixer.controls[name]; const label = names[name]
        // 꺼진 가이드는 음량·뮤트·솔로를 흐리게 두어 켜진 것으로 보이지 않게 한다
        const off = name === 'guide' && !track.enabled
        return <div key={name} className="flex min-w-0 items-center gap-1">
          {name === 'guide' ? <span title={noNotes ? '가이드에 사용할 음표가 없습니다.' : track.enabled ? '가이드 끄기' : '가이드 켜기'}><Switch size="small" aria-label="가이드" checked={track.enabled} disabled={noNotes || mixer.load !== 'ready' || mixer.guideLoading || previewing} onCheckedChange={() => void mixer.toggleGuide()} label={compact ? '가이드' : `가이드 ${track.enabled ? '켜짐' : '꺼짐'}`} className="gap-1 font-semibold [&_[data-switch-label]]:text-xs" /></span> : <span className="font-semibold">{label}</span>}
          <input className={`${compact ? 'w-12' : 'w-20'} min-w-0 disabled:opacity-40`} aria-label={`${label} 음량`} aria-valuetext={`${track.db} dB`} type="range" min={-30} max={6} step={0.5} value={track.db} disabled={off || mixer.load !== 'ready' || previewing} onChange={(event) => mixer.setTrack(name, { db: event.currentTarget.valueAsNumber })} onPointerUp={(event) => { if (name === 'guide') mixer.commitGuide(event.currentTarget.valueAsNumber) }} onKeyUp={(event) => { if (name === 'guide') mixer.commitGuide(event.currentTarget.valueAsNumber) }} onBlur={(event) => { if (name === 'guide') mixer.commitGuide(event.currentTarget.valueAsNumber) }} />
          {!compact && <output className={`w-12 ${off ? 'text-slate-400' : ''}`}>{track.db} dB</output>}
          <button type="button" className={buttonClass} aria-label={`${label} 뮤트`} aria-pressed={track.muted} disabled={off || mixer.load !== 'ready' || previewing} onClick={() => mixer.setTrack(name, { muted: !track.muted })}>M</button>
          <button type="button" className={buttonClass} aria-label={`${label} 솔로`} aria-pressed={track.solo} disabled={off || mixer.load !== 'ready' || previewing} onClick={() => mixer.setTrack(name, { solo: !track.solo })}>S</button>
        </div>
      })}
      <div className="flex items-center gap-1 whitespace-nowrap" title="키와 남녀 전환은 내보내기 첫 번째 키로 저장돼요(최종 −12~+12반음일 때). '곡 전체 이 키로'를 누르면 편집기 재생이 그 키로 바뀌고, 만든 결과는 내보내기에서 다시 써요.">
        <button type="button" className={buttonClass} aria-label="원곡 A/B" title="원곡과 믹스 전환" aria-pressed={mixer.mode === 'original'} onClick={() => void mixer.selectMode(mixer.mode === 'original' ? 'mix' : 'original')} disabled={mixer.mode === 'original' && (mixer.load !== 'ready' || mixer.reduction === null)}>{mixer.mode === 'original' ? '원곡' : '믹스'} A/B</button>
        <button type="button" className={buttonClass} aria-label="키 한 반음 낮추기" disabled={previewing || mixer.key <= -12} onClick={() => mixer.setKey((value) => value - 1)}>−</button>
        <output aria-label="미리듣기 키">{mixer.key > 0 ? `+${mixer.key}` : mixer.key}</output>
        <button type="button" className={buttonClass} aria-label="키 한 반음 높이기" disabled={previewing || mixer.key >= 12} onClick={() => mixer.setKey((value) => value + 1)}>+</button>
        <select aria-label="미리듣기 남녀 전환" disabled={previewing} className="min-w-0 rounded border border-slate-300 bg-white" value={mixer.gender ?? 'none'} onChange={(event) => mixer.setGender(event.currentTarget.value === 'none' ? null : event.currentTarget.value as Gender)}><option value="none">전환 없음</option><option value="m2f">남→여 +5</option><option value="f2m">여→남 −5</option></select>
        {mixer.preview === 'idle' ? <button type="button" className={buttonClass} aria-label="이 키로 20초 듣기" disabled={mixer.load !== 'ready' || mixer.reduction === null || atEnd || total === mixer.playKey || keyOutOfRange || keyBusy} onClick={() => void mixer.hearKey()}>{compact ? '20초 듣기' : '이 키로 20초 듣기'}</button> : <button type="button" className={buttonClass} onClick={mixer.stopPreview}>멈춤</button>}
        {keyBusy ? <button type="button" className={buttonClass} onClick={mixer.cancelKey}>키 바꾸기 취소</button> : total !== mixer.playKey && <button type="button" className={`${buttonClass} font-semibold`} aria-label="곡 전체를 이 키로 재생" title="편집기 재생 전체를 이 키로 바꿔요. 처음 만드는 키는 시간이 걸려요." disabled={mixer.load !== 'ready' || previewing || keyOutOfRange || mixer.guideLoading} onClick={() => void mixer.applyKey(total)}>{compact ? '전체 적용' : '곡 전체 이 키로'}</button>}
      </div>
      {mixer.load === 'ready' && <div role="group" aria-label="만든 키" className="flex items-center gap-1 whitespace-nowrap">
        <span className="text-slate-600">재생 키 <strong>{signed(mixer.playKey)}</strong></span>
        {mixer.readyKeys.filter((value) => value !== mixer.playKey).length > 0 && <span className="text-slate-500">· 만든 키</span>}
        {mixer.readyKeys.filter((value) => value !== mixer.playKey).map((value) => <button key={value} type="button" className={buttonClass} aria-label={`만든 키 ${signed(value)}로 바꿔 듣기`} disabled={keyBusy || previewing || mixer.guideLoading} onClick={() => mixer.chooseReadyKey(value)}>{signed(value)}</button>)}
      </div>}
    </div>
    <div className="flex flex-wrap gap-x-3 text-slate-600" role="status">
      <span title={MR_METHODS[mixer.method].hint}>MR: {MR_METHODS[mixer.method].label}</span>
      {!noNotes && !mixer.controls.guide.enabled && <span>멜로디 가이드는 분리 모델과 따로 켜요. 켜 두면 내보내기에도 들어가요.</span>}
      {(song.status.separation === 'ready' || mixer.load === 'ready') && <span>{mixer.reduction === null ? mixer.errors.peak ? '내보내기 음량 계산 실패' : '내보내기 음량 계산 중' : Number(mixer.reduction.toFixed(1)) === 0 ? `내보내면 음량 감소 없음 (키 ${signed(mixer.playKey)} 기준)` : `내보내면 전체 ${mixer.reduction.toFixed(1)} dB (키 ${signed(mixer.playKey)} 기준)`}</span>}
      {song.status.separation !== 'ready' && mixer.load !== 'ready' && <span>만들면 믹서로 들을 수 있습니다. 원곡은 A/B로 들을 수 있습니다.</span>}
      {noNotes && <span>가이드에 사용할 음표가 없습니다.</span>}
      {(mixer.load === '1/2' || mixer.load === '2/2') && <span>믹서 준비 중 {mixer.load}</span>}
      {mixer.guideLoading && <span>가이드를 불러오는 중</span>}
      {mixer.preview === 'loading' && <span>키 미리듣기를 만드는 중</span>}
      {keyBusy && <span className="inline-flex items-center gap-1" aria-live="polite"><span aria-hidden className="inline-block size-3 animate-spin rounded-full border-2 border-slate-300 border-t-blue-600" />키 {signed(mixer.keyLoading ?? 0)}로 곡 전체를 만드는 중(처음 만드는 키는 시간이 걸려요)</span>}
      {!keyBusy && total !== mixer.playKey && !keyOutOfRange && mixer.load === 'ready' && <span>고른 키 {signed(total)} · 재생은 {signed(mixer.playKey)}</span>}
      {mixer.preview === 'playing' && <span>키 {total > 0 ? '+' : ''}{total} 미리듣기 중</span>}
      {Math.abs(total) > 12 && <span>최종 키는 −12~+12반음이어야 합니다.</span>}
      {atEnd && total !== 0 && <span>곡 끝에서는 재생 위치를 옮긴 뒤 미리 들어 주세요.</span>}
      {(Object.entries(mixer.errors) as [MixerErrorKind, string | null][]).filter(([, message]) => message !== null).map(([kind, message]) => <span key={kind} role="alert" className="text-rose-700">{message} <button type="button" className="underline" onClick={() => mixer.retry(kind)}>다시 시도</button></span>)}
    </div>
  </section>
}
