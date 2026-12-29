import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { CalibrationArt, type CalibrationScene } from '@/features/practice/CalibrationArt'
import { RubyHowTo } from '@/features/songs/RubyHowTo'
import { applyLook, type Look } from '@/features/theme/theme'

const show = (look: Look) => applyLook(look, { dataset: {}, classList: { toggle: () => true } } as never)
const DOT_LOOKS: Look[] = (['terminal', 'rpg'] as const).flatMap((theme) => (['light', 'dark'] as const).map((mode) => ({ theme, mode })))
const SCENES: CalibrationScene[] = ['ready', 'playing', 'done']
const art = (scene: CalibrationScene, phone: boolean, beep = 0) => renderToStaticMarkup(<CalibrationArt scene={scene} phone={phone} beep={beep} />)

afterEach(() => show({ theme: 'default', mode: 'light' }))

describe('시간차 맞추기 그림', () => {
  it('기본 테마는 매끈한 그림이고, 테마를 바꾸면 도트 그림이 된다', () => {
    for (const mode of ['light', 'dark'] as const) {
      show({ theme: 'default', mode })
      expect(art('ready', false)).toContain('viewBox="0 0 360 240"')
      expect(art('ready', false)).toContain('animate-[calibration-approach_3s_ease-in-out_infinite]')
      expect(art('playing', false, 1)).toContain('animate-[calibration-ripple_600ms_ease-out_both]')
    }
    const drawings = DOT_LOOKS.map((look) => { show(look); return art('ready', false) })
    for (const drawing of drawings) expect(drawing).toContain('viewBox="0 0 90 60"')
    expect(new Set(drawings).size).toBe(4)
  })

  it.each(DOT_LOOKS)('$theme $mode 도트는 모두 칸에 맞고 색이 있다', (look) => {
    show(look)
    for (const scene of SCENES) for (const phone of [false, true]) {
      const html = art(scene, phone, 1)
      const paths = [...html.matchAll(/<path\b([^>]*)>/g)].map(([, attributes]) => attributes)
      expect(paths.length).toBeGreaterThan(5)
      for (const attributes of paths) {
        expect(attributes).toMatch(/fill="#[0-9a-f]{6}"/)
        expect(attributes).toMatch(/ d="(?:M\d+ \d+h1v1h-1z)+"/)
      }
    }
  })

  it.each(DOT_LOOKS)('$theme $mode는 장면마다, PC와 폰마다 그림이 다르다', (look) => {
    show(look)
    expect(new Set(SCENES.flatMap((scene) => [art(scene, false), art(scene, true)])).size).toBe(6)
  })

  it('다가오는 이어폰은 한 번에 정해진 칸 수만큼 움직인다', () => {
    show({ theme: 'rpg', mode: 'dark' })
    for (const phone of [false, true]) {
      const html = art('ready', phone)
      const steps = Number(/animate-\[calibration-approach_3s_steps\((\d+)\)_infinite\] motion-reduce:animate-none/.exec(html)?.[1])
      const [, x, y] = /--calibration-from:translate\((-?\d+)(?:px)?, (-?\d+)(?:px)?\)/.exec(html) ?? []
      expect(steps).toBeGreaterThan(1)
      expect([Math.abs(Number(x) % steps), Math.abs(Number(y) % steps)]).toEqual([0, 0])
    }
  })

  it('소리 물결은 시험음이 난 뒤에만 켜진다', () => {
    show({ theme: 'terminal', mode: 'dark' })
    const lit = (beep: number) => art('playing', false, beep).match(/<g opacity="0" class="animate-\[calibration-ripple-dots_/g)?.length ?? 0
    expect([lit(0), lit(1)]).toEqual([0, 3])
    expect(readFileSync('src/renderer/src/styles.css', 'utf8')).toContain('@keyframes calibration-ripple-dots {')
  })
})

it('루비 사용법의 커서는 TUI와 RPG에서 도트다', () => {
  const cursor = () => /<g data-cursor.*?<\/svg>/.exec(renderToStaticMarkup(<RubyHowTo />))?.[0]
  expect(cursor()).not.toContain('crispEdges')
  for (const look of DOT_LOOKS) { show(look); expect(cursor()).toContain('crispEdges') }
})
