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
    expect(html).not.toContain('title=')
    expect(html).toContain(icon === 'trash' ? 'lucide-trash-2' : 'lucide-x')
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain(compact ? 'h-control-mini px-control-pad-mini' : 'h-control-small px-control-pad-small')
    if (danger) expect(html).toContain('text-error-fg')
    expect(html).not.toContain(`>${label}<`)
  })
  it('비활성 이유를 접근성 설명으로 연결한다', () => {
    const html = renderToStaticMarkup(<IconAction label="내보내기" icon="export" disabled reason="먼저 만들기를 마쳐 주세요." onClick={vi.fn()} />)
    const id = html.match(/aria-describedby="([^"]+)"/)?.[1]
    expect(id).toBeTruthy()
    expect(html).toContain(`id="${id}"`)
    expect(html).toContain('먼저 만들기를 마쳐 주세요.')
    expect(html).not.toContain('title=')
    const focusable = html.match(/<span\b[^>]*tabindex="0"[^>]*>/)?.[0]
    expect(focusable).toContain('role="button"')
    expect(focusable).toContain('aria-label="내보내기"')
    expect(focusable).toContain('aria-disabled="true"')
    expect(focusable).toContain(`aria-describedby="${id}"`)
    expect(html.match(/aria-describedby=/g)).toHaveLength(1)
    expect(html.match(/<button\b[^>]*>/)?.[0]).toContain('aria-hidden="true"')
  })
  it('조용한 위험 버튼은 테두리 없이 연한 빨강 호버만 두고, 주요 버튼은 채운 색과 단축키를 알린다', () => {
    const button = (html: string) => html.match(/<button\b[^>]*>/)?.[0] ?? ''
    const quiet = button(renderToStaticMarkup(<IconAction label="취소" icon="close" danger quiet onClick={vi.fn()} />))
    expect(quiet).toContain('border-transparent bg-transparent')
    expect(quiet).toContain('hover:bg-error-subtle')
    expect(quiet).not.toContain('border-border-danger')
    const primary = button(renderToStaticMarkup(<IconAction label="저장" icon="save" primary keyshortcuts="Meta+S" onClick={vi.fn()} />))
    expect(primary).toContain('bg-primary')
    expect(primary).toContain('aria-keyshortcuts="Meta+S"')
  })
  it.each([
    ['주요', { primary: true }, 'bg-white'],
    ['켜진', { pressed: true }, 'bg-brand-600']
  ] as const)('어두운 화면의 %s 버튼은 꺼져도 배경을 지키고 마우스에 반응하지 않는다', (_, look, background) => {
    const classes = renderToStaticMarkup(<IconAction label="재생" icon="play" inverse disabled {...look} onClick={vi.fn()} />).match(/<button\b[^>]*class="([^"]*)"/)?.[1].split(' ')
    expect(classes).toEqual(expect.arrayContaining([`disabled:${background}`, 'disabled:pointer-events-none']))
    expect(classes).not.toContain('disabled:bg-transparent')
  })
  it('이름을 함께 쓰는 버튼은 아이콘 옆에 글자를 두고, 채운 위험 버튼과 눌림 버튼은 채운 색을 쓴다', () => {
    const button = (html: string) => html.match(/<button\b[^>]*>/)?.[0] ?? ''
    const labelled = renderToStaticMarkup(<IconAction label="내보내기" icon="export" showLabel onClick={vi.fn()} />)
    expect(labelled).toContain('lucide-download')
    expect(labelled).toContain('내보내기</button>')
    expect(renderToStaticMarkup(<IconAction label="내보내기" icon="export" onClick={vi.fn()} />)).not.toContain('내보내기</button>')
    expect(button(renderToStaticMarkup(<IconAction label="초기화" icon="reset" danger filled onClick={vi.fn()} />))).toContain('bg-error ')
    expect(button(renderToStaticMarkup(<IconAction label="초기화" icon="reset" danger onClick={vi.fn()} />))).not.toContain('bg-error ')
    const pressed = button(renderToStaticMarkup(<IconAction label="블록 반복" icon="repeat" pressed onClick={vi.fn()} />))
    expect(pressed).toContain('aria-pressed="true"')
    expect(pressed).toContain('bg-primary-subtle')
    expect(button(renderToStaticMarkup(<IconAction label="블록 반복" icon="repeat" pressed={false} onClick={vi.fn()} />))).toContain('aria-pressed="false"')
  })
  it('켜져 있는 버튼의 설명도 접근성 설명으로 연결한다', () => {
    const html = renderToStaticMarkup(<IconAction label="저장" icon="save" primary description="블록 2개의 수정을 저장합니다" onClick={vi.fn()} />)
    const button = html.match(/<button\b[^>]*>/)?.[0] ?? ''
    const id = button.match(/aria-describedby="([^"]+)"/)?.[1]
    expect(id).toBeTruthy()
    expect(html).toContain(`<span id="${id}" hidden="">블록 2개의 수정을 저장합니다</span>`)
    expect(renderToStaticMarkup(<IconAction label="저장" icon="save" onClick={vi.fn()} />)).not.toContain('aria-describedby')
  })
  it('꺼진 버튼은 설명이 있어도 꺼진 이유를 접근성 설명으로 읽힌다', () => {
    const html = renderToStaticMarkup(<IconAction label="저장" icon="save" primary disabled reason="작업 중에는 저장할 수 없습니다" description="블록 2개의 수정을 저장합니다" onClick={vi.fn()} />)
    const id = html.match(/<span\b[^>]*tabindex="0"[^>]*>/)?.[0].match(/aria-describedby="([^"]+)"/)?.[1]
    expect(html).toContain(`<span id="${id}" hidden="">작업 중에는 저장할 수 없습니다</span>`)
    expect(html).not.toContain('블록 2개의 수정을 저장합니다</span>')
    expect(html.match(/aria-describedby=/g)).toHaveLength(1)
  })
  it('ariaLabel이 있으면 접근 가능한 이름만 길게 바꾸고 툴팁은 짧은 이름을 유지한다', () => {
    const html = renderToStaticMarkup(<IconAction label="삭제" ariaLabel="htdemucs 삭제" icon="trash" danger onClick={vi.fn()} />)
    expect(html).toContain('aria-label="htdemucs 삭제"')
    expect(html).not.toContain('aria-label="삭제"')
    expect(html.match(/htdemucs/g)).toHaveLength(1)
    const explained = renderToStaticMarkup(<IconAction label="삭제" ariaLabel="htdemucs 삭제" icon="trash" disabled reason="작업 중" onClick={vi.fn()} />)
    expect(explained.match(/<span\b[^>]*tabindex="0"[^>]*>/)?.[0]).toContain('aria-label="htdemucs 삭제"')
  })
})

it('폰 버튼은 48dp로 그리고 설명 툴팁을 달지 않는다', () => {
  const html = renderToStaticMarkup(<IconAction label="싱크" icon="sync" touch onClick={() => {}} />)
  expect(html).toContain('size-12'); expect(html).toContain('aria-label="싱크"'); expect(html).not.toContain('aria-describedby')
})
