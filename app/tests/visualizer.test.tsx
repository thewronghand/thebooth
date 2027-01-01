import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { SQUARE_VIEWS, WIDE_VIEWS, sourceQuery, splitViews, usedSources, visualizerLabel, visualizerOn, visualizerSlots } from '@/features/editor/visualizer'
import { thumbnailOf } from '@/features/editor/visualizerThumbnails'
import type { AreaPick } from '@/features/editor/useAreaPick'
import { ViewPicker } from '@/features/editor/ViewPicker'
import { VisualizerPicker } from '@/features/editor/VisualizerPicker'
import { applyLook, type Theme } from '@/features/theme/theme'
import type { LayoutChoice, ScreenTheme, VisualizerStyle } from '@/lib/api'

const STYLES: readonly VisualizerStyle[] = ['smooth', 'dots', 'rpg', 'synth', 'dither', 'akira', 'jelly', 'riso']
const CLOSED: AreaPick = { picked: null, opened: null, target: null, reached: () => {}, choose: () => {}, open: () => {}, close: () => {} }

type Element = ReactElement<Record<string, unknown>>
function pickers(node: ReactNode): Element[] {
  if (Array.isArray(node)) return node.flatMap(pickers)
  if (!isValidElement(node)) return []
  const item = node as Element
  return [...(item.type === ViewPicker ? [item] : []), ...pickers(item.props.children as ReactNode)]
}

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
    const html = renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" slots={{ square: 'graph', wide: 'heat' }} disabled={false} pick={CLOSED} onChange={() => {}} />)
    expect(html).toContain('<legend class="mb-2 px-2 font-medium">비주얼라이저</legend>')
    expect(html).toContain('aria-label="왼쪽 비주얼라이저 고르기, 지금 Graph"')
    expect(html).toContain('aria-label="아래 비주얼라이저 고르기, 지금 Heatmap"')
    expect(html.match(/<button /g)).toHaveLength(2)
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(2)
    expect(html.match(/<img [^>]*alt=""/g)).toHaveLength(2)
    for (const name of ['Off', 'Pitch Bars', 'Note Highway']) expect(html).not.toContain(name)
    expect(html).not.toContain('disabled=""')
    expect(renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" slots={{ square: 'off', wide: 'off' }} disabled pick={CLOSED} onChange={() => {}} />).match(/disabled=""/g)).toHaveLength(2)
  })

  it('칸을 나눈 레이아웃이면 있는 칸마다 자리 이름으로 고르게 하고, 전체 배경은 지금 이름 그대로 둔다', () => {
    const legends = (layout?: LayoutChoice) => [...renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" slots={{ square: 'radar', wide: 'bars', second: 'graph' }} layout={layout} disabled={false} pick={CLOSED} onChange={() => {}} />).matchAll(/<legend[^>]*>([^<]+)</g)].map(([, text]) => text)
    expect(legends('tall')).toEqual(['비주얼라이저', '오른쪽 위', '오른쪽 아래', '가사 아래'])
    expect(legends('sheet')).toEqual(['비주얼라이저', '오른쪽', '왼쪽 아래', '가운데 아래'])
    expect(legends('collage')).toEqual(['비주얼라이저', '오른쪽 위', '오른쪽 아래', '왼쪽 가운데', '왼쪽 아래', '가사 아래'])
    expect(legends('strip')).toEqual(['비주얼라이저', '맨 아래 첫째', '맨 아래 둘째', '맨 아래 셋째', '맨 아래 넷째', '맨 위'])
    expect(legends('gauge')).toEqual(['비주얼라이저', '위 가운데', '위 오른쪽', '아래 왼쪽', '아래 가운데', '아래 오른쪽', '위 왼쪽'])
    expect(legends('scene')).toEqual(['비주얼라이저', '오른쪽 위', '오른쪽 아래 첫째', '오른쪽 아래 둘째', '오른쪽 가운데'])
    expect(legends()).toEqual(['비주얼라이저', '왼쪽', '아래'])
  })

  it('칸마다 지금 고른 이름을 보이고, 작은 칸까지 이어 적는다', () => {
    const slots = { square: 'radar', wide: 'bars', second: 'trail', third: 'wave' } as const
    const html = renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" slots={slots} layout="collage" disabled={false} pick={CLOSED} onChange={() => {}} />)
    expect([...html.matchAll(/aria-label="([^"]*) 비주얼라이저 고르기, 지금 ([^"]*)"/g)].map(([, place, name]) => [place, name])).toEqual([['오른쪽 위', 'Radar'], ['오른쪽 아래', 'Melody Trail'], ['왼쪽 가운데', 'Waveform'], ['왼쪽 아래', 'Off'], ['가사 아래', 'Pitch Bars']])
    expect(visualizerOn({ square: 'off', wide: 'off', fourth: 'ridge' })).toBe(true)
    expect(visualizerLabel({ ...slots, fourth: 'ridge' })).toBe('Radar + Melody Trail + Waveform + Ridgeline + Pitch Bars')
    expect(splitViews('tall', { third_view: 'wave' })).toEqual({ second: 'off' })
    expect(splitViews('strip', { third_view: 'wave' })).toEqual({ second: 'off', third: 'wave', fourth: 'off' })
    expect(splitViews('strip', { fifth_view: 'ridge' })).not.toHaveProperty('fifth')
    expect(splitViews('gauge', { third_view: 'wave', fifth_view: 'plexus' })).toEqual({ second: 'off', third: 'wave', fourth: 'off', fifth: 'plexus' })
    expect(splitViews('scene', { second_view: 'graph', third_view: 'wave', fifth_view: 'ridge' })).toEqual({ third: 'wave', fourth: 'off' })
    expect(visualizerOn({ square: 'off', wide: 'off', fifth: 'ridge' })).toBe(true)
    expect(splitViews(undefined, { second_view: 'graph' })).toEqual({})
  })

  it('네모 칸의 목록에서 따라갈 소리를 고르게 하고, 소리를 그리지 않는 칸은 잠근다', async () => {
    let tree: ReactNode = null
    function Probe() { tree = VisualizerPicker({ label: '비주얼라이저', slots: { square: 'spectrum', wide: 'bars', second: 'radar', third: 'wave' }, sources: { square: 'vocals', second: 'mr' }, layout: 'collage', disabled: false, pick: CLOSED, onChange: () => {}, onSourcesChange: () => {} }); return null }
    renderToStaticMarkup(<Probe />)
    const slots = pickers(tree).map(({ props }) => ({ place: props.place, note: props.note, html: renderToStaticMarkup(<>{props.settings as ReactNode}</>) }))
    const drawn = slots.map(({ place, note, html }) => {
      const inputs = [...html.matchAll(/<input[^>]*value="(vocals|mr|both)"[^>]*>/g)]
      return { place, note, picked: inputs.filter(([input]) => input.includes('checked=""')).map(([, value]) => value), locked: inputs.map(([input]) => input.includes('disabled=""')), reason: html.includes('소리를 그리는 비주얼라이저에서 고를 수 있습니다.') }
    })
    const open = [false, false, false]; const shut = [true, true, true]
    expect(drawn).toEqual([
      { place: '오른쪽 위', note: '보컬', picked: ['vocals'], locked: open, reason: false },
      { place: '오른쪽 아래', note: null, picked: ['mr'], locked: shut, reason: true },
      { place: '왼쪽 가운데', note: null, picked: ['both'], locked: open, reason: false },
      { place: '왼쪽 아래', note: null, picked: ['both'], locked: shut, reason: true },
      { place: drawn.at(-1)!.place, note: undefined, picked: [], locked: [], reason: false }
    ])
  })

  it('모든 칸의 목록에 외곽선이 있고, 그림이 잠겨도 목록은 열 수 있다', () => {
    let tree: ReactNode = null
    function Probe() { tree = VisualizerPicker({ label: '비주얼라이저', slots: { square: 'off', wide: 'off', second: 'off' }, layout: 'strip', disabled: false, viewsLocked: true, pick: CLOSED, outline: (slot) => `${slot} 외곽선`, onChange: () => {}, onSourcesChange: () => {} }); return null }
    renderToStaticMarkup(<Probe />)
    const drawn = pickers(tree).map(({ props }) => ({ disabled: props.disabled, viewsLocked: props.viewsLocked, html: renderToStaticMarkup(<>{props.settings as ReactNode}</>) }))
    expect(drawn.map(({ html }) => /\w+ 외곽선/.exec(html)?.[0])).toEqual(expect.arrayContaining(['wide 외곽선', 'square 외곽선', 'second 외곽선']))
    expect(drawn.every(({ disabled, viewsLocked }) => !disabled && viewsLocked)).toBe(true)
    expect(drawn[0].html.match(/disabled=""/g)).toHaveLength(3)
  })

  it('소리를 고른 칸만 요청에 담는다', () => {
    const slots = { square: 'spectrum', second: 'radar', third: 'wave', fourth: 'ridge' } as const
    expect(sourceQuery(usedSources(slots, { square: 'mr', second: 'mr', third: 'both', fourth: 'vocals' }))).toEqual({ square_source: 'mr', fourth_source: 'vocals' })
  })

  it('곡에서 정한 테마와 도트의 견본 그림을 보이고, 어떤 조합이든 견본이 있다', () => {
    const images = (theme: ScreenTheme, dots: boolean) => renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" slots={{ square: 'graph', wide: 'heat' }} theme={theme} dots={dots} disabled={false} pick={CLOSED} onChange={() => {}} />).match(/src="[^"]+"/g) ?? []
    expect(images('terminal', false)).toHaveLength(2)
    expect(images('terminal', false).every((source) => source.includes('-terminal-smooth'))).toBe(true)
    expect(images('default', true).every((source) => source.includes('-default-dots'))).toBe(true)
    const views = [...SQUARE_VIEWS, ...WIDE_VIEWS].flatMap((view) => view === 'off' ? [] : [view])
    const shown = STYLES.flatMap((style) => [true, false].flatMap((dots) => views.map((view) => thumbnailOf(view, { style, dots }))))
    expect(shown).not.toContain(undefined)
    expect(new Set(shown).size).toBe(views.length * STYLES.length * 2)
  })

  it('견본 그림은 앱 테마의 그림체로 보인다', () => {
    const images = (theme: Theme) => { applyLook({ theme, mode: 'light' }, { dataset: {}, classList: { toggle: () => false } } as unknown as HTMLElement); return renderToStaticMarkup(<VisualizerPicker label="비주얼라이저" slots={{ square: 'graph', wide: 'heat' }} disabled={false} pick={CLOSED} onChange={() => {}} />).match(/src="[^"]+"/g) ?? [] }
    for (const [theme, suffix] of [['terminal', '-dots'], ['rpg', '-rpg'], ['dither', '-dither-dots'], ['synth', '-synth-smooth']] as const) {
      expect(images(theme)).toHaveLength(2)
      expect(images(theme).every((source) => source.includes(suffix))).toBe(true)
    }
    expect(images('default').some((source) => /-dots|-rpg/.test(source))).toBe(false)
  })
})
