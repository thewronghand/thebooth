const FORM = 'https://docs.google.com/forms/d/e/1FAIpQLSeU3qKLKFf67TVZdQCmvcrl5QurbBH_WMpNrdo3fLl8rzxkCQ/viewform'
const FIELDS = { kind: 'entry.339924586', version: 'entry.60616868', os: 'entry.1834811129', errors: 'entry.153848487' }
// 외부 제약: Windows에서 shell.openExternal은 2081자가 넘는 주소를 열지 못한다.
export const MAX_FEEDBACK_URL = 2081

export interface Feedback {
  version: string
  os: string
  errors: string[]
}

export function feedbackUrl({ version, os, errors }: Feedback): string {
  const url = new URL(FORM)
  url.searchParams.set('usp', 'pp_url')
  url.searchParams.set(FIELDS.version, version)
  url.searchParams.set(FIELDS.os, os)
  if (errors.length === 0) return url.href
  url.searchParams.set(FIELDS.kind, '버그 제보')
  let filled = url.href
  let text = ''
  for (const line of errors.join('\n\n').split('\n')) {
    text = text ? `${text}\n${line}` : line
    url.searchParams.set(FIELDS.errors, text)
    if (url.href.length > MAX_FEEDBACK_URL) break
    filled = url.href
  }
  return filled
}
