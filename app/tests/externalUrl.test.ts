import { describe, expect, it } from 'vitest'
import { externalUrl } from '@main/externalUrl'

describe('외부 브라우저로 열 주소', () => {
  it('https만 허용한다', () => {
    expect(externalUrl('https://huggingface.co/KimberleyJSN/melbandroformer')).toBe('https://huggingface.co/KimberleyJSN/melbandroformer')
    expect(externalUrl('https://example.com/a b')).toBe('https://example.com/a%20b')
    expect(externalUrl('http://example.com/LICENSE')).toBeNull()
    for (const value of ['file:///etc/passwd', 'javascript:alert(1)', 'mailto:a@b.c', 'https://user:pw@example.com', 'not a url', '', 1, null, undefined, `https://e.com/${'a'.repeat(3000)}`]) {
      expect(externalUrl(value)).toBeNull()
    }
  })
})
