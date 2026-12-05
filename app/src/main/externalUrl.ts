/** 기본 브라우저로 열어도 되는 주소인지. http(s)만 허용하고 사용자 정보가 붙은 주소는 거부한다. */
export function externalUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  let url: URL
  try { url = new URL(value) } catch { return null }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || !url.hostname) return null
  return url.toString()
}
