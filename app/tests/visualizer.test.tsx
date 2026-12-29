import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { sourceQuery, splitViews, usedSources, visualizerLabel, visualizerOn, visualizerSlots } from '@/features/editor/visualizer'
import { VisualizerPicker } from '@/features/editor/VisualizerPicker'
import { applyLook, type Theme } from '@/features/theme/theme'
import type { LayoutChoice } from '@/lib/api'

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
  })

  it('두 칸을 따로 고르게 하고, 고른 항목을 표시한다', () => {
    const html = renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" slots={{ square: 'graph', wide: 'heat' }} disabled={false} onChange={() => {}} />)
    expect(html).toContain('<legend class="mb-2 font-medium">비주얼라이저</legend>')
    for (const name of ['왼쪽', '아래', 'Off', 'Graph', 'Melody Trail', 'Radar', 'Beat Ring', 'Spectrum', 'Ridgeline', 'Waveform', 'Pitch Bars', 'Heatmap', 'Note Highway']) expect(html).toContain(name)
    expect(html.match(/type="radio"/g)).toHaveLength(12)
    expect(html.match(/data-view-name="" class="[^"]*truncate/g)).toHaveLength(12)
    expect(html).toContain('@container')
    expect(html).toContain('grid grid-cols-1 gap-1.5 @[26rem]:grid-cols-2')
    expect(html.match(/checked=""/g)).toHaveLength(2)
    expect(html).toMatch(/checked="" value="graph"/)
    expect(html).toMatch(/checked="" value="heat"/)
    expect(html.match(/<img [^>]*alt=""/g)).toHaveLength(10)
    expect(html).not.toContain('disabled=""')
    expect(renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" slots={{ square: 'off', wide: 'off' }} disabled onChange={() => {}} />).match(/disabled=""/g)).toHaveLength(12)
  })

  it('칸을 나눈 레이아웃이면 있는 칸마다 자리 이름으로 고르게 하고, 전체 배경은 지금 이름 그대로 둔다', () => {
    const legends = (layout?: LayoutChoice) => [...renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" slots={{ square: 'radar', wide: 'bars', second: 'graph' }} layout={layout} disabled={false} onChange={() => {}} />).matchAll(/<legend[^>]*>([^<]+)</g)].map(([, text]) => text)
    expect(legends('tall')).toEqual(['비주얼라이저', '오른쪽 위', '오른쪽 아래', '가사 아래'])
    expect(legends('sheet')).toEqual(['비주얼라이저', '오른쪽', '왼쪽 아래', '가운데 아래'])
    expect(legends('collage')).toEqual(['비주얼라이저', '오른쪽 위', '오른쪽 아래', '왼쪽 가운데', '왼쪽 아래', '가사 아래'])
    expect(legends('strip')).toEqual(['비주얼라이저', '맨 아래 첫째', '맨 아래 둘째', '맨 아래 셋째', '맨 아래 넷째', '맨 위'])
    expect(legends()).toEqual(['비주얼라이저', '왼쪽', '아래'])
  })

  it('작은 칸에는 작은 칸에 들어가는 그림만 고르게 하고, 고르면 그 칸만 바꾼다', () => {
    const slots = { square: 'radar', wide: 'bars', second: 'trail', third: 'wave' } as const
    const html = renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" slots={slots} layout="collage" disabled={false} onChange={() => {}} />)
    expect(html.match(/type="radio"/g)).toHaveLength(8 + 8 + 5 + 5 + 4)
    expect([...html.matchAll(/checked="" value="(\w+)"/g)].map(([, value]) => value)).toEqual(['radar', 'trail', 'wave', 'off', 'bars'])
    expect(visualizerOn({ square: 'off', wide: 'off', fourth: 'ridge' })).toBe(true)
    expect(visualizerLabel({ ...slots, fourth: 'ridge' })).toBe('Radar + Melody Trail + Waveform + Ridgeline + Pitch Bars')
    expect(splitViews('tall', { third_view: 'wave' })).toEqual({ second: 'off' })
    expect(splitViews('strip', { third_view: 'wave' })).toEqual({ second: 'off', third: 'wave', fourth: 'off' })
    expect(splitViews(undefined, { second_view: 'graph' })).toEqual({})
  })

  it('네모 칸마다 따라갈 소리를 고르게 하고, 소리를 그리지 않는 칸은 잠근다', () => {
    const html = renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" slots={{ square: 'spectrum', wide: 'bars', second: 'radar', third: 'wave' }} sources={{ square: 'vocals' }} layout="collage" disabled={false} onChange={() => {}} onSourcesChange={() => {}} />)
    const groups = [...html.matchAll(/role="radiogroup"[^>]*aria-label="([^"]*) 칸이 따라갈 소리".*?<\/fieldset>|aria-label="([^"]*) 칸이 따라갈 소리"/g)].map(([, first, second]) => first ?? second)
    expect(groups).toEqual(['오른쪽 위', '오른쪽 아래', '왼쪽 가운데', '왼쪽 아래'])
    expect([...html.matchAll(/value="(vocals|mr|both)"/g)]).toHaveLength(12)
    const picked = [...html.matchAll(/<input[^>]*value="(?:vocals|mr|both)"[^>]*>/g)].map(([input]) => input)
    expect(picked.filter((input) => input.includes('checked=""')).map((input) => /value="(\w+)"/.exec(input)?.[1])).toEqual(['vocals', 'both', 'both', 'both'])
    expect(picked.map((input) => input.includes('disabled=""'))).toEqual([false, true, false, true].flatMap((locked) => [locked, locked, locked]))
    expect(html.match(/소리를 그리는 비주얼라이저에서 고를 수 있습니다\./g)).toHaveLength(2)
  })

  it('소리를 고른 칸만 요청에 담는다', () => {
    const slots = { square: 'spectrum', second: 'radar', third: 'wave', fourth: 'ridge' } as const
    expect(sourceQuery(usedSources(slots, { square: 'mr', second: 'mr', third: 'both', fourth: 'vocals' }))).toEqual({ square_source: 'mr', fourth_source: 'vocals' })
  })

  it('견본 그림은 앱 테마의 그림체로 보인다', () => {
    const images = (theme: Theme) => { applyLook({ theme, mode: 'light' }, { dataset: {}, classList: { toggle: () => false } } as unknown as HTMLElement); return renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" slots={{ square: 'off', wide: 'off' }} disabled={false} onChange={() => {}} />).match(/src="[^"]+"/g) ?? [] }
    for (const [theme, suffix] of [['terminal', '-dots'], ['rpg', '-rpg']] as const) {
      expect(images(theme)).toHaveLength(10)
      expect(images(theme).every((source) => source.includes(suffix))).toBe(true)
    }
    expect(images('default').some((source) => /-dots|-rpg/.test(source))).toBe(false)
  })
})
