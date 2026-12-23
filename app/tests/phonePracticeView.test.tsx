import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { readPracticeFile } from '@/features/practice/file/practiceFile'
import { practiceView } from '@/phone/practiceScreenSource'

it('폰 연습 화면은 연습 파일에 담긴 비주얼라이저 그림체로 그린다', async () => {
  const file = await readPracticeFile(new Uint8Array(readFileSync('tests/fixtures/practice.boothplay')))
  if (!file.visualizer) throw new Error('비주얼라이저가 없는 시험 파일입니다.')
  expect(practiceView(file).settings.visualizerStyle).toBe('dots')
  expect(practiceView({ ...file, visualizer: { ...file.visualizer, style: 'smooth' } }).settings.visualizerStyle).toBe('smooth')
})
