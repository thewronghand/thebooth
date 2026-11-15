import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BoxOpacityControls, BoxOpacityInput } from '@/features/songs/BoxOpacityInput'
import { committedBoxOpacity } from '@/features/songs/songLogic'

type DraftProps = Parameters<typeof BoxOpacityInput>[0]
type InputEvents = {
  onChange: (event: { target: { value: string } }) => void
  onBlur: (event: { currentTarget: { value: string } }) => void
  onKeyDown: (event: { key: string; preventDefault: () => void; currentTarget: { blur: () => void } }) => void
}
type RangeEvents = { value: number; onValueChange: (value: number) => void }

describe('박스 불투명도 입력', () => {
  it('입력 중 5를 그대로 두고 50을 완성한 뒤 blur·Enter에서 보정한다', () => {
    let value = 60
    let draft = '60'
    const controls = () => BoxOpacityControls({
      value, draft, disabled: false,
      onSlide: (next) => { value = next; draft = String(next) },
      onDraft: (next) => { draft = next },
      onCommit: (next) => { value = committedBoxOpacity(next, value); draft = String(value) }
    })
    const parts = () => controls().props.children as [unknown, ReactElement<RangeEvents>, ReactElement<DraftProps>, unknown]
    const input = () => BoxOpacityInput(parts()[2].props).props as InputEvents
    input().onChange({ target: { value: '5' } })
    expect(draft).toBe('5')
    expect(value).toBe(60)
    input().onChange({ target: { value: '50' } })
    input().onBlur({ currentTarget: { value: draft } })
    expect([value, draft, parts()[1].props.value]).toEqual([50, '50', 50])
    parts()[1].props.onValueChange(75)
    expect([value, draft]).toEqual([75, '75'])
    input().onChange({ target: { value: '5' } })
    const preventDefault = vi.fn()
    input().onKeyDown({ key: 'Enter', preventDefault, currentTarget: { blur: () => input().onBlur({ currentTarget: { value: draft } }) } })
    expect(preventDefault).toHaveBeenCalledOnce()
    expect([value, draft, parts()[1].props.value]).toEqual([10, '10', 10])
    input().onChange({ target: { value: '' } })
    input().onBlur({ currentTarget: { value: draft } })
    expect([value, draft]).toEqual([10, '10'])
  })

  it('슬라이더에 보이는 라벨과 백분율 단위를 연결하고 비활성 상태를 전달한다', () => {
    const html = renderToStaticMarkup(<BoxOpacityControls value={60} draft="60" disabled onSlide={() => {}} onDraft={() => {}} onCommit={() => {}} />)
    expect(html).toMatch(/<label\b[^>]*for="box-opacity"[^>]*>불투명도<\/label>/)
    const slider = html.match(/<input\b[^>]*id="box-opacity"[^>]*>/)?.[0]
    expect(slider).toBeDefined()
    expect(slider).toContain('type="range"')
    expect(slider).toContain('min="10"')
    expect(slider).toContain('max="100"')
    expect(slider).toContain('step="1"')
    expect(slider).toContain('disabled=""')
    expect(slider).toContain('aria-valuetext="60%"')
    expect(slider).toContain('ui-slider')
    expect(slider).toMatch(/class="[^"]*\bw-32\b/)
    expect(slider).not.toContain('width:8rem')
  })
})
