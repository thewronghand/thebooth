import { useState, useSyncExternalStore } from 'react'
import { currentLook, subscribeLook, type Theme } from '@/features/theme/theme'
import { IconAction } from './IconAction'

export const RUBY_HOWTO_LABEL = '사용법: 본문의 가나를 누르면 루비로 올라가고, 루비를 누르면 다시 본문으로 내려옵니다.'
export const RUBY_HOWTO_ROUNDS = 3

type State = 'playing' | 'paused' | 'ended'
// 외부 제약: WCAG 2.2.2는 5초 넘게 움직이는 콘텐츠에 멈춤 수단을 요구한다.
const CONTROL: Record<State, { label: string; icon: 'pause' | 'play' | 'reset' }> = {
  playing: { label: '사용법 애니메이션 일시정지', icon: 'pause' },
  paused: { label: '사용법 애니메이션 재생', icon: 'play' },
  ended: { label: '사용법 애니메이션 다시 보기', icon: 'reset' }
}

// 외부 제약: Tailwind는 소스에 통째로 적힌 클래스 이름만 찾는다.
const MOTION = {
  before: 'animate-[ruby-howto-before_4.8s_linear_3] motion-reduce:animate-none',
  after: 'animate-[ruby-howto-after_4.8s_linear_3] motion-reduce:animate-none',
  cursor: 'animate-[ruby-howto-cursor_4.8s_ease-in-out_3] motion-reduce:animate-none'
} as const

const DOT_CURSOR = ['#', '##', '#o#', '#oo#', '#ooo#', '#oooo#', '#ooo##', '#o#o#', '##.#o#', '....##']
const cursorPath = (cell: string) => DOT_CURSOR.flatMap((row, y) => [...row].flatMap((found, x) => found === cell ? [`M${x} ${y}h1v1h-1z`] : [])).join('')

const DOT_THEMES: readonly Theme[] = ['terminal', 'rpg', 'dither']

function Cursor() {
  const { theme } = useSyncExternalStore(subscribeLook, currentLook, currentLook)
  if (!DOT_THEMES.includes(theme)) return <path d="M0 0 L0 17 L4.5 13 L7.5 20 L10 19 L7 12 L13 12 Z" className="fill-white stroke-slate-900" strokeWidth={1.2} strokeLinejoin="round" />
  return <g transform="scale(2)" shapeRendering="crispEdges"><path d={cursorPath('#')} className="fill-slate-900" /><path d={cursorPath('o')} className="fill-surface" /></g>
}

export function RubyHowTo() {
  const [state, setState] = useState<State>('playing')
  const [round, setRound] = useState(0)
  // 외부 제약: CSS 애니메이션은 display:none을 거쳐 다시 보이면 처음부터 다시 돈다.
  const motion = (part: keyof typeof MOTION) => state === 'ended' ? undefined : state === 'paused' ? `${MOTION[part]} [animation-play-state:paused]` : MOTION[part]
  return <div className="relative shrink-0">
    <svg key={round} role="img" aria-label={RUBY_HOWTO_LABEL} viewBox="0 0 200 96" width={200} height={96} className="rounded-lg bg-slate-50">
      <text x={40} y={80} fontSize={36} className="rpg:text-[32px] fill-slate-900">星</text>
      <g data-frame="before" className={motion('before')}>
        <text x={58} y={40} fontSize={15} textAnchor="middle" className="rpg:text-[16px] fill-brand-600">ほ</text>
        <text x={78} y={80} fontSize={36} className="rpg:text-[32px] fill-slate-900">しが</text>
      </g>
      <g data-frame="after" opacity={0} className={motion('after')}>
        <text x={58} y={40} fontSize={15} textAnchor="middle" className="rpg:text-[16px] fill-brand-600">ほし</text>
        <text x={78} y={80} fontSize={36} className="rpg:text-[32px] fill-slate-900">が</text>
      </g>
      <g data-cursor style={{ transform: 'translate(96px, 64px)' }} className={motion('cursor')} onAnimationEnd={() => setState('ended')}>
        <Cursor />
      </g>
    </svg>
    <span className="absolute right-1 bottom-1 inline-flex rounded-control-mini bg-surface/80 motion-reduce:hidden">
      <IconAction {...CONTROL[state]} dense onClick={() => { if (state === 'ended') { setRound((value) => value + 1); setState('playing') } else setState(state === 'playing' ? 'paused' : 'playing') }} />
    </span>
  </div>
}
