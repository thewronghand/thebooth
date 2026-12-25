import { expect, it } from 'vitest'
import { playbackLock } from '@/features/editor/playbackLock'

type State = Parameters<typeof playbackLock>[0]
const errors = { load: null, peak: null, preview: null, guide: null, original: null, save: null, mixerSave: null, playback: null, key: null }

it.each<[string, Partial<State>, string | null]>([
  ['만들기 전', { load: 'idle' }, '먼저 만들기를 마쳐 주세요.'],
  ['믹서 준비 중', { load: '1/2' }, '믹서를 준비하는 중입니다.'],
  ['믹서 준비 실패', { load: 'error' }, '믹서를 준비하지 못했습니다.'],
  ['음량 계산 중', { reduction: null }, '내보내기 음량을 계산하는 중입니다.'],
  ['음량 계산 실패', { reduction: null, errors: { ...errors, peak: '음량을 계산하지 못했습니다.' } }, '음량을 계산하지 못했습니다.'],
  ['재생 가능', {}, null]
])('%s이면 재생 버튼이 꺼진 이유는 %s', (_name, state, reason) => {
  expect(playbackLock({ load: 'ready', reduction: 0, errors, ...state })).toBe(reason)
})
