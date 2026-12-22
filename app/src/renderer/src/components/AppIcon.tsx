export function AppIcon({ className = '' }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 1024 1024" className={`stage ${className}`}>
    <rect x="32" y="32" width="960" height="960" rx="200" className="fill-brand-600" />
    <g transform="translate(243.2,243.2) scale(22.4)" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19v3" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><rect x="9" y="2" width="6" height="13" rx="3" /></g>
  </svg>
}
