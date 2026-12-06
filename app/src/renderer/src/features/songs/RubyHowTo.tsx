// 루비 확인 사용법: 커서가 본문 가나 "し"를 눌러 루비로 올리고(ほ → ほし), 루비 "し"를 눌러 다시 내린다.
// 순수 SVG + CSS 키프레임(styles.css의 ruby-howto-*). 모션을 줄이면 애니메이션을 끄고 누르기 전 장면에서 멈춘다.
export const RUBY_HOWTO_LABEL = '사용법: 본문의 가나를 누르면 루비로 올라가고, 루비를 누르면 다시 본문으로 내려옵니다.'

export function RubyHowTo() {
  return <svg role="img" aria-label={RUBY_HOWTO_LABEL} viewBox="0 0 200 96" width={200} height={96} className="shrink-0 rounded-lg bg-slate-50">
    <text x={40} y={80} fontSize={36} className="fill-slate-900">星</text>
    {/* 누르기 전: 루비 ほ, 본문 しが */}
    <g data-frame="before" className="animate-[ruby-howto-before_4.8s_linear_infinite] motion-reduce:animate-none">
      <text x={58} y={40} fontSize={15} textAnchor="middle" className="fill-indigo-600">ほ</text>
      <text x={78} y={80} fontSize={36} className="fill-slate-900">しが</text>
    </g>
    {/* 누른 뒤: 루비 ほし, 본문 が */}
    <g data-frame="after" opacity={0} className="animate-[ruby-howto-after_4.8s_linear_infinite] motion-reduce:animate-none">
      <text x={58} y={40} fontSize={15} textAnchor="middle" className="fill-indigo-600">ほし</text>
      <text x={78} y={80} fontSize={36} className="fill-slate-900">が</text>
    </g>
    {/* 커서 끝(0,0)이 누르는 지점. 기본 위치는 본문 し */}
    <g data-cursor style={{ transform: 'translate(96px, 64px)' }} className="animate-[ruby-howto-cursor_4.8s_ease-in-out_infinite] motion-reduce:animate-none">
      <path d="M0 0 L0 17 L4.5 13 L7.5 20 L10 19 L7 12 L13 12 Z" className="fill-white stroke-slate-900" strokeWidth={1.2} strokeLinejoin="round" />
    </g>
  </svg>
}
