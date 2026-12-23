import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { visualizerLabel, visualizerOn, visualizerSlots } from '@/features/editor/visualizer'
import { VisualizerPicker } from '@/features/editor/VisualizerPicker'

describe('비주얼라이저 칸', () => {
  it.each([
    ['설정이 없으면 둘 다 끈다', null, { square: 'off', wide: 'off' }],
    ['예전 음정 막대가 꺼져 있으면 둘 다 끈다', { pitch_bars: false }, { square: 'off', wide: 'off' }],
    ['예전 음정 막대가 켜져 있으면 레이더와 음정 막대', { pitch_bars: true }, { square: 'radar', wide: 'bars' }],
    ['고른 칸은 예전 설정보다 앞선다', { pitch_bars: true, square_view: 'graph', wide_view: 'off' }, { square: 'graph', wide: 'off' }],
    ['고르지 않은 칸만 예전 설정을 따른다', { pitch_bars: true, wide_view: 'heat' }, { square: 'radar', wide: 'heat' }],
    ['예전 설정 없이 한 칸만 고르면 나머지는 끈다', { square_view: 'trail' }, { square: 'trail', wide: 'off' }]
  ] as const)('%s', (_name, defaults, expected) => {
    expect(visualizerSlots(defaults)).toEqual(expected)
  })

  it('한 칸이라도 켜져 있으면 켠 것으로 보고, 켠 칸 이름만 잇는다', () => {
    expect(visualizerOn({ square: 'off', wide: 'off' })).toBe(false)
    expect(visualizerOn({ square: 'off', wide: 'rhythm' })).toBe(true)
    expect(visualizerLabel({ square: 'radar', wide: 'bars' })).toBe('Radar + Pitch Bars')
    expect(visualizerLabel({ square: 'trail', wide: 'off' })).toBe('Melody Trail')
    expect(visualizerLabel({ square: 'off', wide: 'off' })).toBe('')
    expect(visualizerLabel({ square: 'radar', wide: 'bars' }, 'dots')).toBe('Radar + Pitch Bars · 도트')
    expect(visualizerLabel({ square: 'off', wide: 'off' }, 'dots')).toBe('')
  })

  it('두 칸을 따로 고르게 하고, 고른 항목을 표시한다', () => {
    const html = renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" square="graph" wide="heat" style="smooth" disabled={false} onSquare={() => {}} onWide={() => {}} onStyle={() => {}} />)
    expect(html).toContain('<legend class="mb-2 font-medium">비주얼라이저</legend>')
    for (const name of ['왼쪽', '아래', 'Off', 'Graph', 'Melody Trail', 'Radar', 'Pitch Bars', 'Heatmap', 'Note Highway']) expect(html).toContain(name)
    expect(html.match(/type="radio"/g)).toHaveLength(10)
    expect(html.match(/data-view-name="" class="[^"]*truncate/g)).toHaveLength(8)
    expect(html).toContain('@container')
    expect(html).toContain('grid grid-cols-1 gap-1.5 @[26rem]:grid-cols-2')
    expect(html.match(/checked=""/g)).toHaveLength(3)
    expect(html).toMatch(/checked="" value="smooth"/)
    expect(html).toMatch(/checked="" value="graph"/)
    expect(html).toMatch(/checked="" value="heat"/)
    expect(html.match(/<img [^>]*alt=""/g)).toHaveLength(6)
    expect(html).not.toContain('disabled=""')
    expect(renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" square="off" wide="off" style="smooth" disabled onSquare={() => {}} onWide={() => {}} onStyle={() => {}} />).match(/disabled=""/g)).toHaveLength(10)
  })

  it('도트를 고르면 스타일 그림도 도트로 보인다', () => {
    const images = (style: 'smooth' | 'dots') => renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" square="off" wide="off" style={style} disabled={false} onSquare={() => {}} onWide={() => {}} onStyle={() => {}} />).match(/src="[^"]+"/g) ?? []
    expect(images('dots')).toHaveLength(6)
    expect(images('dots').every((source) => source.includes('-dots'))).toBe(true)
    expect(images('smooth').some((source) => source.includes('-dots'))).toBe(false)
  })
})
