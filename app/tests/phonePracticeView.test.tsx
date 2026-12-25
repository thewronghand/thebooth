import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { readPracticeFile } from '@/features/practice/file/practiceFile'
import { practiceView } from '@/phone/practiceScreenSource'

it('폰 연습 화면은 연습 파일에서 비주얼라이저 칸만 받고, 그림체는 받지 않는다', async () => {
  const file = await readPracticeFile(new Uint8Array(readFileSync('tests/fixtures/practice.boothplay')))
  const { settings } = practiceView(file)
  expect(settings).toMatchObject({ squareView: 'radar', wideView: 'bars' })
  expect(settings).not.toHaveProperty('visualizerStyle')
})
