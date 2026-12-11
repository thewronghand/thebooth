import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { InfoTip } from '@/components/InfoTip'
import { LockTip } from '@/components/LockTip'
import { ReasonButton } from '@/components/ReasonButton'
import { screenText, tipOf } from './fixtures'

describe('꺼진 글자 버튼의 이유', () => {
  const wrapper = /<span\b[^>]*role="button"[^>]*>/

  it('꺼진 이유가 있으면 바깥 요소가 포커스와 이름·설명을 받고, 이유는 화면 글로 남지 않는다', () => {
    const html = renderToStaticMarkup(<ReasonButton disabled reason="저장 폴더를 선택해 주세요.">내보내기</ReasonButton>)
    const focusable = html.match(wrapper)?.[0]
    expect(focusable).toContain('tabindex="0"')
    expect(focusable).toContain('aria-label="내보내기"')
    expect(focusable).toContain('aria-disabled="true"')
    expect(tipOf(html, wrapper)).toBe('저장 폴더를 선택해 주세요.')
    expect(screenText(html).trim()).toBe('내보내기')
    const button = html.match(/<button\b[^>]*>/)?.[0]
    expect(button).toContain('disabled=""')
    expect(button).toContain('aria-hidden="true"')
  })

  it('따로 준 이름은 꺼졌을 때도 포커스를 받는 요소에 하나만 남는다', () => {
    const name = /aria-label="여기서부터 20초 맛보기 생성"/g
    const off = renderToStaticMarkup(<ReasonButton aria-label="여기서부터 20초 맛보기 생성" disabled reason="곡 끝이에요.">생성</ReasonButton>)
    expect(off.match(wrapper)?.[0]).toMatch(name)
    expect(off.match(name)).toHaveLength(1)
    const on = renderToStaticMarkup(<ReasonButton aria-label="여기서부터 20초 맛보기 생성">생성</ReasonButton>)
    expect(on.match(/<button\b[^>]*>/)?.[0]).toMatch(name)
    expect(on.match(name)).toHaveLength(1)
  })

  it.each([
    ['켜져 있으면', { disabled: false, reason: '이유' }],
    ['이유 없이 꺼졌으면', { disabled: true, reason: null }]
  ] as const)('%s 평범한 버튼처럼 동작한다', (_name, props) => {
    const html = renderToStaticMarkup(<ReasonButton {...props}>내보내기</ReasonButton>)
    expect(html).not.toMatch(/tabindex|role=|aria-|hidden|이유/)
    expect(html.includes('disabled=""')).toBe(props.disabled)
  })
})

describe('꺼진 칸의 이유', () => {
  it('이유가 있으면 바깥 요소가 포커스와 설명을 받고, 이유는 화면 글로 남지 않는다', () => {
    const html = renderToStaticMarkup(<LockTip reason="이 곡에 음표가 없습니다."><label><input type="checkbox" disabled />음정 막대</label></LockTip>)
    expect(tipOf(html, /<div\b[^>]*tabindex="0"[^>]*>/)).toBe('이 곡에 음표가 없습니다.')
    expect(screenText(html).trim()).toBe('음정 막대')
  })

  it('이유가 없으면 포커스도 설명도 받지 않는다', () => {
    const html = renderToStaticMarkup(<LockTip reason={null}><label><input type="checkbox" />음정 막대</label></LockTip>)
    expect(html).not.toMatch(/tabindex|aria-|hidden/)
  })
})

describe('인포 툴팁', () => {
  it('아이콘이 키보드 포커스와 이름·설명을 받고, 설명은 화면 글로 남지 않는다', () => {
    const html = renderToStaticMarkup(<InfoTip label="루비 처리 설명" description="후리가나를 표시합니다." />)
    const icon = /<span\b[^>]*role="img"[^>]*>/
    expect(html.match(icon)?.[0]).toContain('tabindex="0"')
    expect(html.match(icon)?.[0]).toContain('aria-label="루비 처리 설명"')
    expect(tipOf(html, icon)).toBe('후리가나를 표시합니다.')
    expect(screenText(html).trim()).toBe('')
  })
})
