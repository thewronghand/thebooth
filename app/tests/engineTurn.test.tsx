import { ko, LocaleProvider } from '@thewrong/ui'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { Api, Song } from '@/lib/api'
import type { KeptRecording } from '@/features/practice/recording/recordingStore'
import type { Scoring } from '@/features/practice/recording/useResult'

const mocks = vi.hoisted(() => ({ scoring: null as unknown }))
vi.mock('@/features/practice/recording/useResult', () => ({ useResult: () => mocks.scoring as Scoring }))
import { ResultScreen } from '@/features/practice/recording/ResultScreen'

const recording: KeptRecording = { id: 'one', songId: 'song', takes: [], frames: 0, cut: false, exported: null, exporting: false, scoreError: null }
function markup(scoring: Scoring): string {
  mocks.scoring = scoring
  vi.stubGlobal('window', { thebooth: { platform: 'win32' } })
  try {
    return renderToStaticMarkup(<LocaleProvider messages={ko}><ResultScreen api={{} as Api} song={{ id: 'song' } as Song} recording={recording} lines={[]} keysEnabled onDiscard={() => {}} onAgain={() => {}} /></LocaleProvider>)
  } finally { vi.unstubAllGlobals() }
}

it('점수를 못 낸 결과 화면은 엔진 재시작과 오류 안내를 막지 않고, 녹음을 다시 듣는 화면은 막는다', () => {
  expect(markup({ state: 'stopped', message: '실패', retry: () => {} })).not.toContain('data-hearing')
  expect(markup({ state: 'working', snapshot: null, cancel: () => {} })).not.toContain('data-hearing')
  const analysis = { duration: 10, start: 0, voice_gain: 1, backing_gain: 1, speaker: false, clean: true }
  expect(markup({ state: 'ready', result: { analysis, final: { refusal: 'silent' } } } as unknown as Scoring)).toContain('data-hearing')
})
