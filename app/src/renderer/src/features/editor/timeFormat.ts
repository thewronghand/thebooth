// 표시 시 가장 가까운 1/100초로 반올림하며 1시간 이상도 분을 계속 늘린다.
export function formatTime(seconds: number): string {
  const centiseconds = Math.max(0, Number.isFinite(seconds) ? seconds : 0) * 100
  const ticks = Math.round(centiseconds + Number.EPSILON * Math.max(1, centiseconds))
  const minutes = Math.floor(ticks / 6000)
  const rest = ticks % 6000
  return `${minutes}:${String(Math.floor(rest / 100)).padStart(2, '0')}.${String(rest % 100).padStart(2, '0')}`
}

// 초만 입력하거나 분:초를 입력할 수 있다. 분 뒤의 초는 60 미만이어야 한다.
export function parseTime(text: string): number | null {
  const input = text.trim()
  if (/^\d+(?:\.\d+)?$/.test(input)) {
    const value = Number(input)
    return Number.isFinite(value) ? value : null
  }
  const match = /^(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(input)
  if (!match) return null
  const minutes = Number(match[1]); const seconds = Number(match[2])
  const value = minutes * 60 + seconds
  return seconds < 60 && Number.isFinite(value) ? value : null
}
