import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.mock('@thewrong/ui', async (importOriginal) => ({
  ...await importOriginal<typeof import('@thewrong/ui')>(),
  Tooltip: ({ content, children }: { content: ReactNode; children: ReactNode }) => <div data-tooltip="">{content && <em>{content}</em>}{children}</div>
}))

import { InfoTip } from '@/components/InfoTip'
import { LockTip } from '@/components/LockTip'
import { ReasonButton } from '@/components/ReasonButton'

const shown = (node: ReactNode): string | null => renderToStaticMarkup(node).match(/<em>(.*?)<\/em>/)?.[1].replace(/<[^>]+>/g, '') ?? null

it('꺼진 버튼·칸의 이유와 인포 설명을 호버 툴팁에 넘긴다', () => {
  expect(shown(<ReasonButton disabled reason="이유">버튼</ReasonButton>)).toBe('이유')
  expect(shown(<LockTip reason="이유"><input disabled /></LockTip>)).toBe('이유')
  expect(shown(<InfoTip label="이름" description="설명" />)).toBe('설명')
  expect(shown(<InfoTip label="이름" description="설명" content={<b>목록</b>} />)).toBe('목록')
})

it('꺼지지 않았거나 이유가 없으면 툴팁이 비어 있다', () => {
  expect(shown(<ReasonButton reason="이유">버튼</ReasonButton>)).toBeNull()
  expect(shown(<ReasonButton disabled reason={null}>버튼</ReasonButton>)).toBeNull()
  expect(shown(<LockTip reason={null}><input /></LockTip>)).toBeNull()
})
