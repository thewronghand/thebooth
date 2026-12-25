import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it.each([
  ['PC 앱', 'src/renderer/src/main.tsx'],
  ['폰 앱', 'src/renderer/src/phone/main.tsx']
])('%s은 라이브러리가 스스로 쓰는 글까지 한국어로 보이게 화면 전체를 감싼다', (_, path) => {
  expect(readFileSync(path, 'utf8')).toMatch(/<StrictMode><LocaleProvider messages=\{ko\}>.*<ToastProvider>.*<\/LocaleProvider><\/StrictMode>/s)
})
