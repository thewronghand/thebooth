/** 작업이 진행 중임을 한눈에 보이게 하는 작은 회전 표시. 글자와 함께 쓴다(스크린 리더에는 글자만 읽힌다). 색은 테마 강조색(styles.css의 --color-primary, 인디고)을 따른다. */
export function Spinner({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" data-spinner className={`inline-block size-3 shrink-0 animate-spin rounded-full border-2 border-slate-300 border-t-[var(--color-primary)] ${className}`} />
}
