import { UnstyledButton } from '@thewrong/ui'
import { formatTime } from '@/features/editor/timeFormat'
import { VOCALS_SKIPPED, type FinalScore, type Leaning, type Section } from './finalScore'

export type Scored = Exclude<FinalScore, { refusal: string }>

const LEANINGS: Record<Exclude<Leaning, null>, string> = { high: '음이 높음', low: '음이 낮음' }
const percent = (value: number) => `${Math.round(value * 100)}%`

function CutNotice() {
  return <p role="status" className="break-keep text-center text-xs text-amber-200">녹음을 저장하지 못한 뒷부분은 빠졌습니다.</p>
}

export function ScoreTotal({ value }: { value: number }) {
  return <div className="text-center"><p className="text-sm text-brand-200">최종 점수</p><output aria-label="최종 점수" className="text-7xl font-bold tabular-nums">{value}</output></div>
}

export function ScoreFacts({ scored: { score, share }, className }: { scored: Scored; className: string }) {
  const facts = [['음정', percent(score.pitch)], ['박자', percent(score.rhythm)], ['부른 비율', percent(share)]]
  return <dl className={className}>{facts.map(([name, value]) => <div key={name} className="flex justify-between"><dt className="text-brand-200">{name}</dt><dd className="font-bold tabular-nums">{value}</dd></div>)}</dl>
}

export function ScoreNotices({ cut, vocalsSkipped }: { cut: boolean; vocalsSkipped: boolean }) {
  return <>
    {cut && <CutNotice />}
    {vocalsSkipped && <p role="status" className="break-keep text-center text-xs text-amber-200">{VOCALS_SKIPPED}</p>}
  </>
}

export function NoScore({ refusal, cut }: { refusal: string; cut: boolean }) {
  return <div className="ui-scrollbar flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-3 overflow-y-auto p-6 text-center">
    <p className="text-sm text-brand-200">최종 점수</p>
    <p className="text-6xl font-bold">–</p>
    <p role="status" className="max-w-md break-keep">{refusal}</p>
    {cut && <CutNotice />}
  </div>
}

export function SectionList({ sections, at, onPlay, className = 'py-2' }: { sections: readonly Section[]; at: number; onPlay: (start: number) => void; className?: string }) {
  return <ol aria-label="구간별 결과" className="ui-scrollbar min-h-0 min-w-0 flex-1 space-y-1 overflow-y-auto rounded-xl border border-brand-700 bg-black/20 p-2">
    {sections.map((section) => {
      const current = at >= section.start && at < section.end
      const name = section.text ?? `${formatTime(section.start)} – ${formatTime(section.end)}`
      return <li key={section.start}><UnstyledButton type="button" aria-label={`${name}부터 듣기`} aria-current={current || undefined} className={`flex w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white ${className} ${current ? 'bg-white/15' : ''}`} onClick={() => onPlay(section.start)}>
        <span className="w-14 shrink-0 tabular-nums text-brand-200">{formatTime(section.start)}</span>
        <span className="min-w-0 flex-1 truncate">{section.text ?? ''}</span>
        {section.leaning && <span className="shrink-0 rounded-full bg-amber-300 px-2 py-0.5 text-xs font-semibold text-slate-900">{LEANINGS[section.leaning]}</span>}
        {section.score ? <span className="w-8 shrink-0 text-right font-bold tabular-nums">{section.score.value}</span> : <span className="shrink-0 text-brand-300">안 부름</span>}
      </UnstyledButton></li>
    })}
  </ol>
}
