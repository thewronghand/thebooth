import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AlignmentNotice } from '@/features/songs/AlignmentNotice'

it('공용 정렬 안내는 앱의 편집기 동선으로 표시한다', () => {
  const html = renderToStaticMarkup(<AlignmentNotice issue={{ kind: 'alignment', reason: 'partial', message: '확인이 필요합니다.', suggestions: ['타이밍 단계에서 해당 줄의 위치를 직접 정하세요.', '보컬이 작거나 묻힌 구간이면 만들기 설정에서 분리 모델을 바꿔 다시 만들어 보세요.'], failed_blocks: [1], suspects: [], log_path: null }} />)
  expect(html).toContain('편집기 타임라인에서 해당 줄을 끌어 위치를 정하세요.')
  expect(html).toContain('[다시 만들기]에서 분리 모델을 바꿔 다시 만들어 보세요.')
  expect(html).not.toContain('타이밍 단계에서')
})
