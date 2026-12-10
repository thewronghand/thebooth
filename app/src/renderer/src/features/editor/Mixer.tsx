import { Button, Slider, Switch, Tooltip } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { Spinner } from '@/components/Spinner'
import { MR_METHODS, totalSemitones } from '@/features/songs/songLogic'
import type { Song } from '@/lib/api'
import { keyName, keyProgress, playableKeys } from './keyLogic'
import { KeySwitcher } from './KeySwitcher'
import type { TrackName } from './mixerEngine'
import type { MixerErrorKind, useMixer } from './useMixer'

interface Props { mixer: ReturnType<typeof useMixer>['mixer']; song: Song; compact: boolean; position: number; duration: number; keyOpen: boolean; onKeyOpenChange: (open: boolean) => void }
const names: Record<TrackName, string> = { mr: 'MR', vocals: '보컬', guide: '가이드' }

function BarToggle({ label, tip, pressed, disabled, onClick, children }: { label: string; tip: string; pressed: boolean; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return <Tooltip content={tip}><span className="inline-flex"><Button type="button" size="mini" variant={pressed ? 'primary' : 'secondary'} appearance={pressed ? 'filled' : 'outlined'} aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>{children}</Button></span></Tooltip>
}

export function Mixer({ mixer, song, compact, position, duration, keyOpen, onKeyOpenChange }: Props) {
  const total = totalSemitones({ key: mixer.key, gender: mixer.gender })
  const noNotes = song.status.notes !== 'ready' || song.note_count === 0
  const previewing = mixer.preview !== 'idle'
  const atEnd = duration > 0 && position >= duration
  const keyBusy = mixer.keyLoading !== null
  return <section aria-label="믹서" className="shrink-0 border-y border-slate-200 bg-slate-50 px-2 py-1 text-xs">
    <fieldset disabled={!song.source} className={`flex min-w-0 items-center gap-y-1 ${compact ? 'flex-nowrap gap-x-1' : 'flex-wrap gap-x-4'}`}>
      {(['mr', 'vocals', 'guide'] as const).map((name) => {
        const track = mixer.controls[name]; const label = names[name]
        const off = name === 'guide' && !track.enabled
        return <div key={name} className="flex min-w-0 items-center gap-1">
          {name === 'guide' ? <Tooltip content={noNotes ? '가이드에 사용할 음표가 없습니다.' : track.enabled ? '가이드 끄기' : '가이드 켜기'}><span className="inline-flex"><Switch size="small" aria-label="가이드" checked={track.enabled} disabled={noNotes || mixer.load !== 'ready' || mixer.guideLoading || previewing || keyBusy} onCheckedChange={() => void mixer.toggleGuide()} label={compact ? '가이드' : `가이드 ${track.enabled ? '켜짐' : '꺼짐'}`} className="gap-1 font-semibold [&_[data-switch-label]]:text-xs" /></span></Tooltip> : <span className="font-semibold">{label}</span>}
          <Slider className={compact ? 'w-12' : 'w-24'} aria-label={`${label} 음량`} min={-30} max={6} step={0.5} snapPoints={compact ? undefined : [0]} value={track.db} formatValue={(value) => `${value} dB`} disabled={off || mixer.load !== 'ready' || previewing} onValueChange={(db) => mixer.setTrack(name, { db })} onPointerUp={(event) => { if (name === 'guide') mixer.commitGuide(event.currentTarget.valueAsNumber) }} onKeyUp={(event) => { if (name === 'guide') mixer.commitGuide(event.currentTarget.valueAsNumber) }} onBlur={(event) => { if (name === 'guide') mixer.commitGuide(event.currentTarget.valueAsNumber) }} />
          {!compact && <output className={`w-14 whitespace-nowrap tabular-nums ${off ? 'text-slate-400' : ''}`}>{track.db} dB</output>}
          <BarToggle label={`${label} 뮤트`} tip="뮤트: 이 소리를 끕니다." pressed={track.muted} disabled={off || mixer.load !== 'ready' || previewing} onClick={() => mixer.setTrack(name, { muted: !track.muted })}>M</BarToggle>
          <BarToggle label={`${label} 솔로`} tip="솔로: 솔로를 켠 소리만 들려줍니다." pressed={track.solo} disabled={off || mixer.load !== 'ready' || previewing} onClick={() => mixer.setTrack(name, { solo: !track.solo })}>S</BarToggle>
        </div>
      })}
      <div className="flex items-center gap-1 whitespace-nowrap">
        <BarToggle label="원곡 A/B" tip="원곡과 믹스를 번갈아 듣습니다." pressed={mixer.mode === 'original'} disabled={mixer.mode === 'original' && (mixer.load !== 'ready' || mixer.reduction === null)} onClick={() => void mixer.selectMode(mixer.mode === 'original' ? 'mix' : 'original')}>{mixer.mode === 'original' ? '원곡' : '믹스'} A/B</BarToggle>
        <KeySwitcher mixer={mixer} atEnd={atEnd} open={keyOpen} onOpenChange={onKeyOpenChange} />
      </div>
    </fieldset>
    <div className="flex flex-wrap gap-x-3 text-slate-600" role="status">
      <Tooltip content={MR_METHODS[mixer.method].hint}><span>MR: {MR_METHODS[mixer.method].label}</span></Tooltip>
      {(song.status.separation === 'ready' || mixer.load === 'ready') && <span>{mixer.reduction === null ? mixer.errors.peak ? '내보내기 음량 계산 실패' : '내보내기 음량 계산 중' : Number(mixer.reduction.toFixed(1)) === 0 ? `내보내면 음량 감소 없음 (${keyName(mixer.playKey)} 기준)` : `내보내면 전체 ${mixer.reduction.toFixed(1)} dB (${keyName(mixer.playKey)} 기준)`}</span>}
      {(mixer.load === '1/2' || mixer.load === '2/2') && <span>믹서 준비 중 {mixer.load}</span>}
      {mixer.guideLoading && <span>가이드를 불러오는 중</span>}
      {keyBusy && <span className="inline-flex items-center gap-1" aria-live="polite"><Spinner />{keyProgress(mixer.keyLoading ?? 0, playableKeys(mixer))} <Button type="button" appearance="link" onClick={mixer.cancelKey}>취소</Button></span>}
      {!keyBusy && total !== mixer.playKey && mixer.load === 'ready' && <span>내보내기 첫 번째 키 {keyName(total)} · 재생 키 {keyName(mixer.playKey)}</span>}
      {(Object.entries(mixer.errors) as [MixerErrorKind, string | null][]).filter(([, message]) => message !== null).map(([kind, message]) => <span key={kind} role="alert" className="text-rose-700">{message} <Button type="button" appearance="link" color="inherit" onClick={() => mixer.retry(kind)}>다시 시도</Button></span>)}
    </div>
  </section>
}
