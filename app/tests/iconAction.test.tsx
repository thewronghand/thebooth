import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { IconAction } from '@/features/songs/IconAction'

describe('삭제와 선택 취소 아이콘 버튼', () => {
  it.each([
    ['곡 삭제', 'trash', true, false],
    ['삭제', 'trash', true, false],
    ['지우기', 'trash', false, false],
    ['가사 지우기', 'trash', true, false],
    ['선택 취소', 'close', false, true],
    ['원키 삭제', 'close', false, true]
  ] as const)('%s 버튼에 접근성 이름과 설명을 유지한다', (label, icon, danger, compact) => {
    const html = renderToStaticMarkup(<IconAction label={label} icon={icon} danger={danger} compact={compact} onClick={vi.fn()} />)
    expect(html).toContain(`aria-label="${label}"`)
    expect(html).toContain(`title="${label}"`)
    expect(html).toContain(icon === 'trash' ? 'lucide-trash-2' : 'lucide-x')
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain(compact ? 'h-control-mini px-control-pad-mini' : 'h-control-small px-control-pad-small')
    if (danger) expect(html).toContain('text-error-fg')
    expect(html).not.toContain(`>${label}<`)
  })
})
