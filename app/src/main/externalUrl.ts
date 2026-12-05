/** 기본 브라우저로 열어도 되는 주소인지. https만 허용하고(라이선스 링크는 모두 https) 사용자 정보가 붙은 주소는 거부한다. */
export function externalUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  let url: URL
  try { url = new URL(value) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null
  return url.toString()
}
