import { Pause, Play, RotateCcw } from 'lucide-react'
import { useState } from 'react'

// 루비 확인 사용법: 커서가 본문 가나 "し"를 눌러 루비로 올리고(ほ → ほし), 루비 "し"를 눌러 다시 내린다.
// 순수 SVG + CSS 키프레임(styles.css의 ruby-howto-*). 모션을 줄이면 애니메이션을 끄고 누르기 전 장면에서 멈춘다.
// 움직임이 5초를 넘으므로(WCAG 2.2.2) 3회만 돌고 누르기 전 장면에서 멈추며, 버튼으로 일시정지·재생·다시 보기를 한다.
export const RUBY_HOWTO_LABEL = '사용법: 본문의 가나를 누르면 루비로 올라가고, 루비를 누르면 다시 본문으로 내려옵니다.'
export const RUBY_HOWTO_ROUNDS = 3

type State = 'playing' | 'paused' | 'ended'
const CONTROL: Record<State, { label: string; icon: typeof Play }> = {
  playing: { label: '사용법 애니메이션 일시정지', icon: Pause },
  paused: { label: '사용법 애니메이션 재생', icon: Play },
  ended: { label: '사용법 애니메이션 다시 보기', icon: RotateCcw }
}

// Tailwind가 소스에서 찾을 수 있게 클래스 이름은 통째로 적는다(반복 횟수 3 = RUBY_HOWTO_ROUNDS)
const MOTION = {
  before: 'animate-[ruby-howto-before_4.8s_linear_3] motion-reduce:animate-none',
  after: 'animate-[ruby-howto-after_4.8s_linear_3] motion-reduce:animate-none',
  cursor: 'animate-[ruby-howto-cursor_4.8s_ease-in-out_3] motion-reduce:animate-none'
} as const

export function RubyHowTo() {
  const [state, setState] = useState<State>('playing')
  // 다시 보기는 SVG를 새로 그려 애니메이션을 처음부터 돌린다
  const [round, setRound] = useState(0)
  // 끝나면 애니메이션 클래스를 빼 기본 장면에 멈춘다. 남겨 두면 display:none(만들기 모달의 보관 div·숨긴 단계)을 거쳐 다시 보일 때
  // 애니메이션이 처음부터 다시 3회 도는데 버튼은 "다시 보기"라 멈출 수 없다. 다시 보기는 key로 SVG를 새로 그려 재시작한다
  const motion = (part: keyof typeof MOTION) => state === 'ended' ? undefined : state === 'paused' ? `${MOTION[part]} [animation-play-state:paused]` : MOTION[part]
  const control = CONTROL[state]
  const Icon = control.icon
  return <div className="relative shrink-0">
    <svg key={round} role="img" aria-label={RUBY_HOWTO_LABEL} viewBox="0 0 200 96" width={200} height={96} className="rounded-lg bg-slate-50">
      <text x={40} y={80} fontSize={36} className="fill-slate-900">星</text>
      {/* 누르기 전: 루비 ほ, 본문 しが */}
      <g data-frame="before" className={motion('before')}>
        <text x={58} y={40} fontSize={15} textAnchor="middle" className="fill-indigo-600">ほ</text>
        <text x={78} y={80} fontSize={36} className="fill-slate-900">しが</text>
      </g>
      {/* 누른 뒤: 루비 ほし, 본문 が */}
      <g data-frame="after" opacity={0} className={motion('after')}>
        <text x={58} y={40} fontSize={15} textAnchor="middle" className="fill-indigo-600">ほし</text>
        <text x={78} y={80} fontSize={36} className="fill-slate-900">が</text>
      </g>
      {/* 커서 끝(0,0)이 누르는 지점. 기본 위치(정지·끝 장면)는 본문 し */}
      {/* 커서 애니메이션 끝을 전체 끝으로 본다 — 세 애니메이션(MOTION)의 길이(4.8s)·반복 횟수(3)가 같아야 한다 */}
      <g data-cursor style={{ transform: 'translate(96px, 64px)' }} className={motion('cursor')} onAnimationEnd={() => setState('ended')}>
        <path d="M0 0 L0 17 L4.5 13 L7.5 20 L10 19 L7 12 L13 12 Z" className="fill-white stroke-slate-900" strokeWidth={1.2} strokeLinejoin="round" />
      </g>
    </svg>
    {/* 모션을 줄이면 처음부터 멈춰 있으므로 조작 버튼도 숨긴다 */}
    <button type="button" aria-label={control.label} title={control.label} className="absolute right-1 bottom-1 inline-flex size-6 items-center justify-center rounded-full bg-white/80 text-slate-600 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)] motion-reduce:hidden"
      onClick={() => { if (state === 'ended') { setRound((value) => value + 1); setState('playing') } else setState(state === 'playing' ? 'paused' : 'playing') }}>
      <Icon size={14} aria-hidden="true" />
    </button>
  </div>
}
