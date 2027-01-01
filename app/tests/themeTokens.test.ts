import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { THEMES, type Mode } from '@/features/theme/theme'
import config from '../electron.vite.config'
import phoneConfig from '../vite.phone.config'

const APP = 'src/renderer/src'
const LIBRARY = 'node_modules/@thewrong/ui/dist'
const TOKEN_THEMES = THEMES.map(({ value }) => value).filter((theme) => !['default', 'terminal', 'rpg'].includes(theme))
const LOOKS = TOKEN_THEMES.flatMap((theme) => (['light', 'dark'] as const).map((mode) => [theme, mode] as const))

type Tokens = Map<string, string>
type Oklab = [number, number, number]

const read = (path: string) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
function collect(tokens: Tokens, css: string, wanted: (selector: string) => boolean): void {
  for (const [, selector, body] of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    if (!wanted(selector.trim())) continue
    for (const [, name, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) tokens.set(name, value.trim())
  }
}

function tokensOf(theme: string, mode: Mode, stage = false): Tokens {
  const tokens: Tokens = new Map([['--color-white', '#ffffff']])
  const dark = mode === 'dark'
  collect(tokens, read(`${LIBRARY}/tokens.css`), (selector) => /^(?::root|@theme)/.test(selector) && !selector.includes('dark'))
  collect(tokens, read(`${APP}/styles.css`), (selector) => selector === '@theme')
  collect(tokens, read(`${LIBRARY}/themes/${theme}.css`), (selector) => selector.startsWith(`[data-theme="${theme}"][data-theme],`) || dark && selector.startsWith(`[data-theme="${theme}"][data-theme]:where(.dark`))
  for (const file of ['token-themes', theme]) collect(tokens, read(`${APP}/${file}.css`), (selector) => {
    const scope = /^:root(?::is\([^)]*\)|\[data-theme='\w+'\])(.*)$/.exec(selector)
    return scope !== null && selector.includes(`'${theme}'`) && (scope[1] === '' || dark && scope[1] === '.dark' || stage && scope[1] === ' .stage')
  })
  return tokens
}

const linear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
function oklabOf(hex: string): Oklab {
  const [r, g, b] = [1, 3, 5].map((at) => linear(parseInt(hex.slice(at, at + 2), 16) / 255))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
function luminance([lightness, a, b]: Oklab): number {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  const channels = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  const [red, green, blue] = channels.map((value) => Math.min(1, Math.max(0, value)))
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function colorOf(tokens: Tokens, value: string): Oklab {
  const named = /^var\((--[\w-]+)\)$/.exec(value)
  if (named) {
    const next = tokens.get(named[1])
    if (next === undefined) throw new Error(`${named[1]} 변수가 없습니다.`)
    return colorOf(tokens, next)
  }
  const mixed = /^color-mix\(in oklab, (.+) ([\d.]+)%, (.+)\)$/.exec(value)
  if (mixed) {
    const [first, second] = [colorOf(tokens, mixed[1]), colorOf(tokens, mixed[3])]
    const share = Number(mixed[2]) / 100
    return first.map((channel, index) => channel * share + second[index] * (1 - share)) as Oklab
  }
  const hex = { white: '#ffffff', black: '#000000' }[value] ?? value
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`읽을 수 없는 색: ${value}`)
  return oklabOf(hex)
}

function contrast(tokens: Tokens, text: string, ground: string): number {
  const [dim, bright] = [text, ground].map((name) => luminance(colorOf(tokens, `var(--color-${name})`))).sort((a, b) => a - b)
  return (bright + 0.05) / (dim + 0.05)
}
const weak = (tokens: Tokens, pairs: readonly string[], least: number) => pairs.flatMap((pair) => {
  const [text, ground] = pair.split(' ')
  const ratio = contrast(tokens, text, ground)
  return ratio < least ? [`${pair} ${ratio.toFixed(2)}`] : []
})

const SOURCES = (readdirSync(APP, { recursive: true }) as string[]).filter((file) => /\.tsx?$/.test(file)).map((file) => readFileSync(join(APP, file), 'utf8')).join('\n')
const USED = [...new Set([...SOURCES.matchAll(/-(?:\(--color-)?((?:slate|brand|rose|amber|emerald|green)-\d{2,3}|waveform|playhead|surface|titlebar(?:-text)?)\b/g)].map(([, name]) => name))]

describe('라이브러리 토큰으로 만든 테마의 색', () => {
  it.each(LOOKS)('%s %s에 앱이 쓰는 색 변수가 모두 있다', (theme, mode) => {
    const own: Tokens = new Map()
    for (const file of ['token-themes', theme]) collect(own, read(`${APP}/${file}.css`), (selector) => selector.startsWith(':root') && !selector.includes(' .') && selector.includes(`'${theme}'`))
    expect(USED.length).toBeGreaterThan(30)
    expect(USED.filter((name) => !own.has(`--color-${name}`))).toEqual([])
    const tokens = tokensOf(theme, mode)
    for (const name of USED) expect(() => colorOf(tokens, `var(--color-${name})`)).not.toThrow()
  })

  it.each(LOOKS)('%s %s의 글자는 바탕과 4.5:1 이상 차이 난다', (theme, mode) => {
    const pairs = ['titlebar-text titlebar', 'slate-900 surface', 'slate-900 slate-100', 'slate-800 surface', 'slate-700 surface', 'slate-600 surface', 'slate-500 surface', 'slate-900 brand-100', 'slate-900 rose-200', 'slate-900 amber-100', 'brand-700 surface', 'brand-800 brand-50', 'rose-700 surface', 'rose-800 rose-50', 'amber-700 surface', 'amber-900 amber-50']
    expect(weak(tokensOf(theme, mode), pairs, 4.5)).toEqual([])
  })

  it.each(LOOKS)('%s %s의 어두운 연습 화면에서도 글자가 읽힌다', (theme, mode) => {
    expect(weak(tokensOf(theme, mode, true), ['white brand-950', 'white brand-900', 'white brand-800', 'white brand-700', 'brand-200 brand-950', 'brand-300 brand-950'], 4.5)).toEqual([])
  })

  it.each(LOOKS)('%s %s의 파형은 기본 테마만큼 바탕과 구별된다', (theme, mode) => {
    expect(weak(tokensOf(theme, mode), ['waveform surface'], 2.5)).toEqual([])
  })

  it.each(LOOKS)('%s %s의 재생선은 바탕·선택 틀과 구별된다', (theme, mode) => {
    const tokens = tokensOf(theme, mode)
    expect(weak(tokens, ['playhead surface'], 3)).toEqual([])
    const [line, frame] = ['playhead', 'brand-600'].map((name) => colorOf(tokens, `var(--color-${name})`))
    expect(Math.hypot(...line.map((channel, index) => channel - frame[index]))).toBeGreaterThan(0.08)
  })
})

describe('색이 하나뿐인 아키라', () => {
  it('곡 전체 미니맵의 경고 블록은 오류와 다른 무늬로 구별한다', () => {
    expect(read(`${APP}/akira.css`)).toMatch(/\[data-minimap-index\]\[data-problem-level='warning'\] \{\s*background: repeating-linear-gradient/)
  })
})

describe('묶은 글꼴', () => {
  interface Inline { build: { assetsInlineLimit: (file: string, content: Buffer) => boolean | undefined } }
  it.each([['PC', (config as { renderer: Inline }).renderer], ['폰', phoneConfig as Inline]])('%s 앱의 CSP가 막는 data: 글꼴이 되지 않게 크기와 상관없이 파일로 남긴다', (_, { build }) => {
    const limit = build.assetsInlineLimit
    const font = readdirSync(`${LIBRARY}/themes/akira`, { recursive: true }).map(String).find((file) => file.endsWith('.woff2'))!
    expect([limit(font, Buffer.alloc(1)), limit('old.woff', Buffer.alloc(1)), limit('picture.webp', Buffer.alloc(1))]).toEqual([false, false, undefined])
  })
})
