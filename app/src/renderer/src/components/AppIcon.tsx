/** 앱 아이콘(build/icon.svg와 같은 그림). 시작 화면 제목 옆에 쓴다. */
export function AppIcon({ className = '' }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 1024 1024" className={className}>
    <defs><linearGradient id="thebooth-app-icon" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6366f1" /><stop offset="1" stopColor="#4338ca" /></linearGradient></defs>
    <rect x="32" y="32" width="960" height="960" rx="200" fill="url(#thebooth-app-icon)" />
    <g transform="translate(243.2,243.2) scale(22.4)" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19v3" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><rect x="9" y="2" width="6" height="13" rx="3" /></g>
  </svg>
}
