import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isWithinRendererRoot, rendererFilePath } from '@main/rendererProtocol'

const root = resolve('/app/out/renderer')

describe('패키징 화면 파일 경로', () => {
  it('같은 호스트의 렌더러 파일만 선택한다', () => {
    expect(rendererFilePath('app://thebooth/index.html', root)).toBe(join(root, 'index.html'))
    expect(rendererFilePath('app://thebooth/assets/main%20file.js?x=1', root)).toBe(join(root, 'assets/main file.js'))
    expect(isWithinRendererRoot(root, join(root, 'assets/main.js'))).toBe(true)
    expect(isWithinRendererRoot(root, resolve(root, '../secret'))).toBe(false)
  })
  it.each([
    'app://other/index.html', 'app://thebooth:123/index.html', 'app://user@thebooth/index.html',
    'https://thebooth/index.html', 'app://thebooth/../secret', 'app://thebooth/%2e%2e/secret',
    'app://thebooth/a/%2e%2e/secret', 'app://thebooth/%2fetc/passwd', 'app://thebooth//etc/passwd',
    'app://thebooth/a%5c..%5csecret', 'app://thebooth/\\secret', 'app://thebooth/C:/secret',
    'app://thebooth/%00secret', 'app://thebooth/%invalid', 'app://thebooth/'
  ])('위험한 URL을 거부한다: %s', (url) => {
    expect(rendererFilePath(url, root)).toBeNull()
  })
})
