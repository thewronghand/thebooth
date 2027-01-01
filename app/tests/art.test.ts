import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LayerBox, SoundSource, VisualizerStyle } from '@/lib/api'
import { PIECES, type ArtView } from '@/features/editor/live/art/catalog'
import { THEME_COLORS, trackOf } from '@/features/editor/live/art/artPainter'
import { DotSteps, ramp } from '@/features/editor/live/art/dotSteps'
import { balanced, breadth } from '@/features/editor/live/art/type'
import { livePainters, slotPainters } from '@/features/editor/live/live'
import type { Look } from '@/features/editor/live/look'
import type { Scene } from '@/features/editor/live/scene'
import { RESUME_SECONDS, REST_STRENGTH, paintFrame } from '@/features/editor/live/slot'
import type { Sound } from '@/features/editor/live/sound'
import { ART_GROUPS, drawsSound } from '@/features/editor/visualizer'
import { LOOK, SONG, SONG_END, recorder, type Call } from './fixtures/liveCalls'

const VIEWS = Object.keys(PIECES) as ArtView[]
const STYLES: readonly VisualizerStyle[] = ['smooth', 'dots', 'rpg']
const SIZES = [[104, 136], [174, 188], [260, 136], [290, 290], [376, 204], [638, 216], [260, 520], [900, 400]] as const
const WORD_VIEWS: ReadonlySet<ArtView> = new Set<ArtView>(['starwords', 'scatter', 'tumbler'])
const MELODY_VIEWS = ['glide', 'score', 'census', 'tally', 'unravel', 'monotype', 'keys'] as const
const SECONDS = 24
const EXTRA_METHODS = ['closePath', 'ellipse', 'rotate', 'scale', 'arcTo', 'bezierCurveTo', 'setLineDash', 'transform', 'resetTransform']

function heard(seed: number): Sound {
  const [rate, count, waveRate] = [30, 48, 2500]
  const wavy = (length: number, step: number) => Uint8Array.from({ length }, (_, index) => Math.round(127.5 + 127.5 * Math.sin(index * step + seed)))
  return {
    levels: { rate, count, values: wavy(SECONDS * rate * count, 0.37) },
    pan: { count, values: wavy(SECONDS * rate * count, 0.11) },
    stereo: { rate: waveRate, left: wavy(SECONDS * waveRate, 0.2), right: wavy(SECONDS * waveRate, 0.23) },
    hits: Array.from({ length: SECONDS * 4 }, (_, index) => [index / 4 + seed / 50, (index + seed) % 3, 0.4 + index % 4 * 0.2]),
    tones: Array.from({ length: SECONDS * 3 }, (_, index) => [index / 3, index / 3 + 0.5, 40 + (index * 7 + seed) % 45]),
    beats: { at: Array.from({ length: SECONDS * 2 }, (_, index) => index / 2), firstBar: 1 }
  }
}

const VOCALS: Sound = { ...heard(2), tones: undefined }
const WORDS = ['작은 ', '불빛 ', '하나', '켜 ', '두고 ', 'hello', '우리 ', '이름을 ', '불러', '봐요'].map((text, index) => [2 + index * 2, 3.5 + index * 2, text, Math.floor(index / 3)] as const)
const FULL: Scene = { ...SONG, notes: SONG.notes.filter(({ end }) => end < SECONDS), sound: heard(0), alone: { vocals: VOCALS, mr: heard(4) }, words: WORDS.map((word) => [...word]) }
const EMPTY: Scene = { ...FULL, sound: undefined, alone: {}, words: [] }
const LONG = 240
const REPEATED: Scene = {
  ...FULL, words: [],
  notes: Array.from({ length: LONG * 2 }, (_, index) => ({ ...SONG.notes[0], start: index / 2, end: index / 2 + 0.4, midi: 60 + index % 4 * 4 })),
  sound: { beats: { at: Array.from({ length: LONG * 2 }, (_, index) => index / 2), firstBar: 3 }, hits: [[0, 0, 1], [120, 1, 1]] }
}
const DRUMS: Scene = { ...FULL, sound: { ...heard(0), tones: [] }, alone: { mr: { ...heard(4), tones: [] } } }
const SILENT: Scene = { ...FULL, sound: { levels: { rate: 30, count: 48, values: new Uint8Array(48 * 30 * 3) }, hits: [], tones: [] }, words: [] }

const pixels = (data: Uint8ClampedArray) => createHash('sha256').update(data).digest('hex')
let sheets: { width: number; height: number; calls: Call[]; readable: boolean }[] = []
let developed: Uint8ClampedArray[] = []
let returned: Uint8ClampedArray[] = []
const read = new WeakSet<Uint8ClampedArray>()

function letters(width: number, height: number): ImageData {
  const image = new ImageData(width, height)
  for (let index = 3; index < image.data.length; index += 4) image.data[index] = index % 28 < 14 ? 255 : 0
  return image
}

beforeEach(() => {
  sheets = []
  developed = []
  returned = []
  vi.stubGlobal('ImageData', class {
    readonly data: Uint8ClampedArray
    constructor(readonly width: number, readonly height: number) { this.data = new Uint8ClampedArray(width * height * 4) }
  })
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext(_kind: string, options?: CanvasRenderingContext2DSettings) {
      const { context, calls } = recorder()
      const known = context as unknown as Record<string, unknown>
      sheets.push({ width: this.width, height: this.height, calls, readable: options?.willReadFrequently ?? false })
      const extra = Object.fromEntries<(...args: unknown[]) => unknown>(EXTRA_METHODS.map((name) => [name, (...args) => { calls.push([name, ...args]) }]))
      const gradient = (...args: unknown[]) => { calls.push(['gradient', ...args]); return { addColorStop: (...stop: unknown[]) => { calls.push(['stop', ...stop]) } } }
      extra.arc = (...args) => { if (Number(args[2]) < 0) throw new Error(`음수 반지름 ${String(args[2])}`); calls.push(['arc', ...args]) }
      extra.putImageData = (image: unknown) => { const { data } = image as ImageData; developed.push(data); if (read.has(data)) returned.push(data); calls.push(['putImageData', pixels(data)]) }
      extra.getImageData = (_x: unknown, _y: unknown, width: unknown, height: unknown) => {
        calls.push(['getImageData', width, height])
        const image = letters(Number(width), Number(height))
        read.add(image.data)
        return image
      }
      extra.createImageData = (width: unknown, height: unknown) => new ImageData(Number(width), Number(height))
      return new Proxy(known, { get: (object, key: string) => extra[key] ?? (key.endsWith('Gradient') ? gradient : object[key]) })
    }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

interface Choice { size?: readonly [number, number]; style?: VisualizerStyle; dots?: boolean; source?: SoundSource; scene?: Scene; scale?: number; look?: Look; bare?: boolean }

function painted(view: ArtView, moments: readonly number[], { size = [290, 290], style = 'smooth', dots, source = 'both', scene = FULL, scale = 1, look = LOOK, bare = false }: Choice = {}): Call[][] {
  const box: LayerBox = [40, 100, 40 + size[0], 100 + size[1]]
  const before = sheets.length
  const [painter] = slotPainters(scene, view, 'off', { square: box, wide: box }, style, { sources: { square: source }, dots })
  return moments.map((moment) => {
    for (const { calls } of sheets) calls.length = 0
    painter.cover?.(recorder().context, bare ? { ...look, bare: [box] } : look, moment, scale)
    return sheets.slice(before).flatMap(({ calls }) => calls.map(([name, ...args]): Call => [name, ...args.map((value) => typeof value === 'object' ? String(name) : value)]))
  })
}

const numbers = (calls: readonly Call[]) => calls.flatMap(([, ...args]) => args.flat(2)).filter((value) => typeof value === 'number')
const written = (calls: readonly Call[]) => calls.filter(([name]) => name === 'fillText').map(([, body]) => String(body)).join('')
const MOMENTS = [0, 2.6, 7.31, 15, SECONDS - 0.01, SECONDS + 20]

describe('새 비주얼라이저 그림', () => {
  it.each(['curtain', 'kurage', 'drift'] as const)('%s: 도트에서는 되읽는 그림판에 옮겨 그리는 빛 그림판도 되읽기용이다', (view) => {
    const before = sheets.length
    painted(view, [7.31], { style: 'dots' })
    const made = sheets.slice(before)
    const reads = made.filter(({ calls }) => calls.some(([name]) => name === 'getImageData'))
    expect(reads.length).toBeGreaterThan(0)
    expect(made.filter(({ readable }) => readable)).toHaveLength(reads.length * 2)
  })
  it.each(VIEWS)('%s: 도트에서 픽셀을 되읽는 그림판만 되읽기용으로 만든다', (view) => {
    for (const style of STYLES) {
      const before = sheets.length
      painted(view, [7.31], { style })
      const made = sheets.slice(before)
      const reads = made.filter(({ calls }) => calls.some(([name]) => name === 'getImageData'))
      expect(reads.every(({ readable }) => readable)).toBe(true)
      expect(made.some(({ readable }) => readable)).toBe(reads.length > 0)
    }
  })

  it('고르는 목록에 하나씩 빠짐없이 있고, 모두 따라갈 소리를 고를 수 있다', () => {
    expect([...ART_GROUPS.flatMap(({ views }) => views)].sort()).toEqual([...VIEWS].sort())
    expect(VIEWS.every(drawsSound)).toBe(true)
  })

  it.each(VIEWS)('%s: 어떤 크기의 칸과 자료에서도 셀 수 없는 값을 그리지 않는다', (view) => {
    for (const [scene, sources] of [[FULL, ['vocals', 'mr', 'both']], [EMPTY, ['both']], [SILENT, ['both']]] as const) {
      for (const [index, size] of SIZES.entries()) {
        for (const source of sources) {
          for (const calls of painted(view, MOMENTS, { size, style: STYLES[index % 3], source, scene })) {
            const wrong = calls.find(([, ...args]) => args.some((value) => value === undefined || Number.isNaN(value) || String(value).includes('NaN')))
            if (wrong || !numbers(calls).every(Number.isFinite)) expect.fail(`${size.join('×')} ${source} ${JSON.stringify(wrong)}`)
          }
        }
      }
    }
  })

  it('도트를 켜고 끄면 색은 그대로 두고 그리는 크기만 바뀐다', () => {
    const drawn = (style: VisualizerStyle, dots?: boolean) => {
      const before = sheets.length
      const calls = painted('kurage', [7.31], { style, dots })[0]
      return { width: sheets[before].width, calls }
    }
    for (const style of STYLES) {
      const [plain, dotted] = [drawn(style, false), drawn(style, true)]
      expect(dotted.width).toBeLessThan(plain.width)
      expect(drawn(style)).toEqual(style === 'smooth' ? plain : dotted)
    }
    expect(drawn('rpg', false).calls).not.toEqual(drawn('smooth', false).calls)
  })

  it.each(VIEWS)('%s: 음 없이 때림만 있는 반주와, 같은 마디가 되풀이되는 긴 곡도 그린다', (view) => {
    for (const [scene, source, at] of [[DRUMS, 'mr', [7.31]], [REPEATED, 'both', [0, 121, LONG - 0.1]]] as const) {
      for (const size of [[104, 136], [290, 290]] as const) for (const calls of painted(view, at, { size, scene, source })) expect(numbers(calls).every(Number.isFinite)).toBe(true)
    }
  })

  it.each(VIEWS)('%s: 노래를 따라 움직이고, 같은 순간은 다시 그려도 같다', (view) => {
    const [first, later, again] = painted(view, [7.31, 9.02, 7.31])
    expect(later).not.toEqual(first)
    expect(again).toEqual(first)
  })

  it.each(VIEWS)('%s: 고른 소리에 따라 그림이 달라진다', (view) => {
    const at = [7.31, 9.02]
    const [vocals, mr] = (['vocals', 'mr'] as const).map((source) => painted(view, at, { source }))
    expect(mr).not.toEqual(vocals)
  })

  it.each(VIEWS)('%s: 테마마다 색을 바꾼다', (view) => {
    const grounds = STYLES.map((style) => painted(view, [7.31], { style })[0].find(([name, key]) => name === 'set' && key === 'fillStyle')?.[2])
    expect(new Set(grounds).size).toBe(3)
  })

  it('나눈 낱말은 붙이고 띄어쓰기는 그대로 둔다', () => {
    const scene: Scene = { ...FULL, words: [[2, 3, '夜空に光', 0], [3, 4, 'る星を ', 0], [4, 5, '見た', 0]] }
    const rows = painted('tumbler', [2.5], { scene })[0].filter(([name]) => name === 'fillText').map(([, body]) => body)
    expect(rows.join('')).toBe('夜空に光る星を見た')
    expect(rows.every((row) => String(row).trim() === row)).toBe(true)
    const spaced = painted('tumbler', [2.5], { scene: { ...FULL, words: [[2, 3, '夜空', 0], [3, 4, 'に ', 0], [4, 5, '光', 0]] } })[0]
    expect(spaced.filter(([name]) => name === 'fillText').map(([, body]) => body)).toContain('夜空に')
  })

  it('줄 사이가 짧아도 부르기 시작한 줄로 바로 바꾸고, 부르는 순서를 따른다', () => {
    const track = trackOf({ ...FULL, words: [[9, 10, '앞줄', 0], [10.1, 11, '다음', 1], [20, 21, '나중', 3], [15, 16, '먼저', 4]] }, 'both')
    const at = (moment: number) => track.line(moment).map(([, , text]) => text).join('')
    expect([5, 9.9, 10.15, 11.5, 12.5, 15.5, 16.5, 19, 20.1, 99].map(at)).toEqual(['앞줄', '앞줄', '다음', '다음', '먼저', '먼저', '먼저', '나중', '나중', '나중'])
  })

  it('앞줄이 끝나고 다음 줄이 곧 시작하면 미리 바꾼다', () => {
    const track = trackOf({ ...FULL, words: [[9, 10, '앞줄', 0], [10.8, 11, '다음', 1]] }, 'both')
    expect([10.3, 10.6].map((moment) => track.line(moment)[0][2])).toEqual(['앞줄', '다음'])
  })

  it('Scatter는 낱말마다 부르는 때에만 글자를 강조한다', () => {
    const lit = (words: Scene['words'], moment: number) => {
      const [calls] = painted('scatter', [moment], { scene: { ...FULL, words } })
      const [accent] = painted('scatter', [1.5], { scene: { ...FULL, words: [[1, 2, '가', 0]] } })[0].filter(([name, key]) => name === 'set' && key === 'fillStyle').slice(-1)
      const color = (value: unknown) => String(value).split(',').slice(0, 3).join(',')
      return calls.flatMap(([name, body], index) => name === 'fillText' && color(calls[index - 1][2]) === color(accent[2]) ? [String(body)] : []).join('')
    }
    const rested: Scene['words'] = [[10, 11, '작은 ', 0], [19, 20, '불빛', 0]]
    const long: Scene['words'] = [[10, 18, '작은 ', 0], [18, 20, '불빛', 0]]
    expect([10.2, 14, 17, 19.2].map((moment) => lit(rested, moment))).toEqual(['작', '', '', '불'])
    expect([10.2, 14.5, 17, 19.2].map((moment) => lit(long, moment))).toEqual(['작', '작은', '작은', '불빛'])
  })

  it('Tumbler는 글자가 가장 크게 나오는 자리에서 줄을 바꾸고, 영문은 한글보다 좁게 센다', () => {
    expect(balanced(['우리 ', '이름을 ', '불러 ', '봐요'], 300)).toEqual(['우리', '이름을', '불러 봐요'])
    expect(balanced(['call ', 'our ', 'names ', 'tonight'], 300)).toEqual(['call our', 'names', 'tonight'])
    expect(balanced(['오늘'], 300)).toEqual(['오늘'])
    expect(balanced(['夜空に', '光る', '星を'], 300)).toEqual(['夜空に', '光る', '星を'])
    expect(balanced(['夜空に光', 'る星を見', '上げて ', '君と'], 300)).toEqual(['夜空に光', 'る星を見', '上げて 君と'])
    expect(balanced(['love ', 'Danc', 'ing踊', 'る ', '光る星を', 'yeah ', 'Danc', 'ing踊', 'る ', 'yeah'], 300).join('|')).not.toMatch(/Danc\||踊\|/)
    expect(balanced(['夜空に、', '光る星を', '見'], 300)).toEqual(['夜空に、', '光る星を', '見'])
    expect(balanced(['遠い日々', 'を思い出', 'す'], 300)).toEqual(['遠い日々', 'を思い出', 'す'])
    const size = (body: string) => {
      const [calls] = painted('tumbler', [2.5], { scene: { ...FULL, words: [[2, 3, body, 0]] } })
      return Math.max(...sheets.flatMap(({ calls }) => calls).concat(calls).filter(([name, key]) => name === 'set' && key === 'font').map(([, , font]) => parseFloat(String(font).split(' ')[1])))
    }
    expect(size('tonight')).toBeGreaterThan(size('노래하던밤에') * 1.3)
  })

  it.each(['call our names tonight', '우리 이름을 불러 봐요', '夜空に、光る星を「見た」', 'don’t 멈추지 마 …'])('「%s」: 글꼴의 실제 폭으로도 Tumbler와 Scatter의 칸을 넘지 않는다', (line) => {
    const actual = (text: string) => Array.from(text).reduce((sum, letter) => sum + (/[가-힣ぁ-ん一-龥、「」]/.test(letter) ? 1 : 0.602), 0)
    const words: Scene['words'] = (line.match(/\S+\s*/g) ?? []).map((text, index) => [2 + index, 3 + index, text, 0])
    const sizeOf = (calls: readonly Call[]) => Math.max(...calls.filter(([name, key]) => name === 'set' && key === 'font').map(([, , font]) => parseFloat(String(font).split(' ')[1])))
    const rows = balanced(words.map(([, , text]) => text), 300)
    painted('tumbler', [2.5], { scene: { ...FULL, words } })
    expect(Math.max(...rows.map(actual)) * sizeOf(sheets.flatMap(({ calls }) => calls).filter(([name, key, font]) => name !== 'set' || key !== 'font' || String(font).startsWith('700')))).toBeLessThanOrEqual(300)
    const [calls] = painted('scatter', [2.5], { size: [290, 290], scene: { ...FULL, words } })
    expect(actual(line) * sizeOf(calls)).toBeLessThanOrEqual(290)
  })

  it('둥근 따옴표와 말줄임표를 곧은 따옴표만큼 좁게 센다', () => {
    expect(breadth('don’t “…”')).toBeCloseTo(breadth("don't '.'"))
  })

  it('Scatter는 영문을 한글보다 촘촘히 놓아 더 크게 쓴다', () => {
    const size = (body: string) => {
      const [calls] = painted('scatter', [2.5], { scene: { ...FULL, words: [[2, 3, body, 0]] } })
      return Math.max(...calls.filter(([name, key]) => name === 'set' && key === 'font').map(([, , font]) => parseFloat(String(font).split(' ')[1])))
    }
    expect(size('abcdefghijklmnopqrst')).toBeGreaterThan(size('가나다라마바사아자차카타파하거너더러머버') * 1.3)
  })

  it('Census는 묶음 첫머리에서 시작하는 음을 한 칸만 표시한다', () => {
    const beats = { at: Array.from({ length: 48 }, (_, index) => index / 2), firstBar: 0 }
    const scene: Scene = { ...FULL, notes: [{ ...SONG.notes[0], start: 8, end: 9, midi: 60 }], sound: { beats }, alone: {} }
    const marks = (moment: number) => painted('census', [moment], { scene })[0].filter(([name]) => name === 'strokeRect').length
    expect([7.99, 8, 8.01, 8.05].map(marks)).toEqual([0, 1, 1, 1])
  })

  it('Starwords는 작은 칸에서도 낱말을 겹치지 않는다', () => {
    const letter = recorder().context.measureText('가').width
    for (let line = 0; line < 30; line++) {
      const words: Scene['words'] = ['우리 ', '함께 ', '했던 ', '그날 ', '밤에 ', '노래'].map((text, index) => [2 + index / 2, 2.5 + index / 2, text, line])
      const spots = painted('starwords', [5], { size: [104, 136], scene: { ...FULL, words } })[0].filter(([name]) => name === 'fillText').map(([, body, x, y]) => [Number(x), Number(x) + String(body).length * letter, Number(y)])
      spots.forEach(([left, right, y], index) => { for (const other of spots.slice(index + 1)) expect(left < other[1] && other[0] < right && Math.abs(y - other[2]) < 6).toBe(false) })
    }
  })

  it.each([[104, 136], [290, 290]] as const)('Starwords는 %d×%d 칸에서도 긴 낱말을 자르지 않는다', (width, height) => {
    const words: Scene['words'] = [[2, 3, '그대를 ', 0], [3, 4, '사랑하였습니다', 0]]
    const letter = recorder().context.measureText('가').width
    for (const [name, body, x] of painted('starwords', [3.5], { size: [width, height], scene: { ...FULL, words } })[0]) {
      if (name === 'fillText') expect(Number(x) + String(body).length * letter).toBeLessThanOrEqual(width)
    }
  })

  it.each(['score', 'tally', 'ledger'] as const)('%s: 첫 마디 앞에는 마디 번호를 적지 않는다', (view) => {
    const late: Scene = { ...FULL, sound: { ...heard(0), beats: { at: Array.from({ length: 40 }, (_, index) => 0.3 + index / 2), firstBar: 0 } } }
    const labels = painted(view, [0], { scene: late })[0].filter(([name]) => name === 'fillText').map(([, body]) => Number(body)).filter(Number.isFinite)
    expect(labels).toContain(1)
    expect(Math.min(...labels)).toBe(1)
  })

  it('길게 끄는 음은 끝날 때까지 울린다', () => {
    const track = trackOf({ ...FULL, notes: [{ ...SONG.notes[0], start: 0, end: 12, midi: 60 }, { ...SONG.notes[0], start: 1, end: 2, midi: 64 }] }, 'vocals')
    expect(track.sounding(11).map(([, , midi]) => midi)).toEqual([60])
    expect(track.sounding(12.1)).toEqual([])
  })

  it.each(['curtain', 'kurage', 'drift'] as const)('%s: 미리보기 크기와 상관없이 같은 빛을 그린다', (view) => {
    const light = (scale: number) => painted(view, [7.31], { size: [200, 160], scale })[0].filter(([name]) => name === 'putImageData')
    expect(light(0.4)).toHaveLength(1)
    expect(light(0.4)).toEqual(light(1.5))
  })

  it.each([...WORD_VIEWS])('%s: 지금 부르는 가사를 쓴다', (view) => {
    const [calls] = painted(view, [2.5])
    expect(written(calls)).toContain('작')
    expect(written(painted(view, [2.5], { scene: { ...FULL, words: [] } })[0])).not.toContain('작')
  })

  it.each(MELODY_VIEWS)('%s: 보컬을 고르면 반주의 음을 그리지 않는다', (view) => {
    const other = { ...FULL, alone: { vocals: { ...VOCALS, tones: heard(9).tones }, mr: heard(4) } }
    expect(painted(view, [7.31], { source: 'vocals', scene: other })).toEqual(painted(view, [7.31], { source: 'vocals' }))
  })

  it('부르는 키를 옮기면 보컬과 반주의 음이름이 함께 옮겨진다', () => {
    const box: LayerBox = [0, 0, 290, 290]
    const keyed = (semitones: number, midi: number) => {
      const scene = { notes: [[0, 20, midi]] as [number, number, number][], levels: [], level_rate: 20, shade: [], boxes: { square: box, wide: box }, sound: { mr: { tones: [[0, 20, midi - 12]] as [number, number, number][] } } }
      const before = sheets.length
      livePainters(scene, 'unravel', 'off', semitones)[0].paint(recorder().context, LOOK, 5)
      return sheets[before].calls.filter(([, value]) => typeof value !== 'object')
    }
    expect(keyed(3, 60)).toEqual(keyed(0, 63))
    expect(keyed(3, 60)).not.toEqual(keyed(0, 60))
  })

  it('영상 크기에 맞춰 또렷하게 그리고, 도트 테마는 도트 한 칸에 한 번만 그린다', () => {
    painted('string', [3], { size: [200, 100], scale: 1.5, bare: true })
    painted('string', [3], { size: [200, 100], style: 'dots', scale: 1.5, bare: true })
    expect(sheets.filter(({ width }) => width > 1).map(({ width, height }) => [width, height])).toEqual([[300, 150], [100, 50]])
  })

  it('보컬만 따라가는 그림은 노래가 쉬는 동안 바탕은 두고 내용만 바탕색 쪽으로 흐려진다', () => {
    const quiet = SONG_END + 30
    const veils = (source: SoundSource, moment: number) => {
      sheets = []
      const [painter] = slotPainters(FULL, 'string', 'off', { square: [0, 0, 200, 100], wide: [0, 0, 1, 1] }, 'smooth', { sources: { square: source } })
      const target = recorder()
      paintFrame(target.context, [painter], { shade: [[0, 'dark']], opacity: 100 }, moment, 1, () => null)
      expect(target.calls.filter(([name]) => name === 'drawImage')).toHaveLength(1)
      return sheets.flatMap(({ calls }) => calls).filter(([name, key]) => name === 'set' && key === 'globalAlpha').map(([, , value]) => value)
    }
    expect(veils('vocals', quiet)).toEqual([1 - REST_STRENGTH])
    expect(veils('vocals', FULL.notes[3].start)).toEqual([])
    expect(veils('mr', quiet)).toEqual([])
  })

  it('다음 노래 직전에는 멈춘 그림 위에 새 그림을 겹쳐 바꾼다', () => {
    const next = SONG_END + 30
    const again: Scene = { ...FULL, notes: [...FULL.notes, { start: next, end: next + 1, midi: 60 }] }
    sheets = []
    const [painter] = slotPainters(again, 'string', 'off', { square: [0, 0, 200, 100], wide: [0, 0, 1, 1] }, 'smooth', { sources: { square: 'vocals' } })
    const target = recorder()
    paintFrame(target.context, [painter], { shade: [[0, 'dark']], opacity: 100 }, next - RESUME_SECONDS / 2, 1, () => null)
    expect(sheets).toHaveLength(2)
    const [held, fresh] = sheets.map(({ calls }) => calls.filter(([name, key]) => name === 'drawImage' || (name === 'set' && key === 'globalAlpha')))
    expect(held).toEqual([['set', 'globalAlpha', 1 - REST_STRENGTH], ['set', 'globalAlpha', expect.closeTo(0.5)], ['drawImage', expect.anything(), 0, 0]])
    expect(fresh).toEqual([])
    expect(target.calls.filter(([name]) => name === 'drawImage')).toHaveLength(1)
  })

  it.each(STYLES)('%s: 모든 그림이 둘레의 밝기에 맞춘 테마 색으로 바탕을 칠한다', (style) => {
    for (const tone of ['dark', 'light'] as const) {
      const look: Look = { shade: [[0, tone]], opacity: 90 }
      for (const view of VIEWS) {
        painted(view, [7.31], { size: [104, 136], style, look })
        const grounds = sheets.splice(0).flatMap(({ calls }) => calls.filter(([name, value, hue]) => name === 'set' && value === 'fillStyle' && hue === THEME_COLORS[style][tone].ground))
        expect(grounds.length, `${view} ${tone}`).toBeGreaterThan(0)
      }
    }
  })

  it('어느 그림도 테마가 바뀌어도 그대로인 색을 쓰지 않는다. 흑백 그늘만 예외다', () => {
    const looks = STYLES.flatMap((style) => (['dark', 'light'] as const).map((tone) => ({ style, tone })))
    for (const view of VIEWS) {
      const used = new Map<string, number>()
      for (const { style, tone } of looks) {
        const [calls] = painted(view, [7.31], { style, look: { shade: [[0, tone]], opacity: 90 } })
        const hues = calls.flatMap((call) => call.filter((value): value is string => typeof value === 'string' && /^(#|rgb)/.test(value) && !/^rgba\((0,0,0|255,255,255),/.test(value)))
        for (const hue of new Set(hues.map((value) => value.replace(/,[\d.]+\)$/, (tail) => value.startsWith('rgba') ? ')' : tail)))) {
          used.set(hue, (used.get(hue) ?? 0) + 1)
        }
      }
      expect([...used].filter(([, count]) => count >= STYLES.length), view).toEqual([])
    }
  })

  const GLOWING: ReadonlySet<ArtView> = new Set<ArtView>(['curtain', 'kurage', 'drift', 'starwords', 'berries'])
  const channels = (color: string) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16))
  const DOT_COLORS = [THEME_COLORS.dots.dark, THEME_COLORS.dots.light, THEME_COLORS.rpg.dark, THEME_COLORS.rpg.light]
    .map(({ ground, hues, ink }) => [ground, ...hues, ink].map(channels))
  const lightness = ([red, green, blue]: readonly number[]) => 0.299 * red + 0.587 * green + 0.114 * blue

  it('색이 번지는 그림은 도트 테마에서만, 다 그린 뒤에 색을 단계로 끊는다', () => {
    for (const style of STYLES) {
      for (const view of VIEWS) {
        returned = []
        const [calls] = painted(view, [9.2], { style })
        const stepped = style !== 'smooth' && GLOWING.has(view)
        expect([style, view, returned.length]).toEqual([style, view, stepped ? 1 : 0])
        if (!stepped) continue
        const { ground, hues, ink } = THEME_COLORS[style].dark
        const allowed = new Set(ramp([ground, ...hues, ink].map(channels)).map(String))
        const [data] = returned
        expect(Array.from({ length: 28 }, (_, dot) => String([...data.slice(dot * 4, dot * 4 + 3)])).every((color) => allowed.has(color))).toBe(true)
        const names = calls.map(([name]) => name)
        expect(calls.filter(([name]) => name === 'getImageData').at(-1)).toEqual(['getImageData', 145, 145])
        const after = names.slice(names.lastIndexOf('getImageData') + 1)
        expect([style, view, after.filter((name) => ['drawImage', 'gradient', 'fillRect'].includes(name))]).toEqual([style, view, []])
        if (view === 'starwords') expect(after).toContain('fillText')
      }
    }
  })

  it('색 단계는 바탕에서 글자색까지 한 방향으로만 밝아지거나 어두워지고, 섞여 탁해진 색은 넣지 않는다', () => {
    for (const stops of DOT_COLORS) {
      const shades = ramp(stops)
      const far = shades.map((shade) => Math.abs(lightness(shade) - lightness(stops[0])))
      expect(far).toEqual([...far].sort((a, b) => a - b))
      expect(shades[0]).toEqual(stops[0])
      expect(shades.at(-1)).toEqual(stops.at(-1))
      expect(shades.length).toBeGreaterThanOrEqual(7)
    }
    expect(ramp([[0, 0, 40], [140, 170, 255], [255, 216, 60]])).toEqual([[0, 0, 40], [70, 85, 148], [140, 170, 255], [255, 216, 60]])
  })

  it('빨강·초록·파랑을 눈에 보이는 밝기대로 센다', () => {
    const image = new ImageData(3, 1)
    image.data.set([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255])
    new DotSteps([[0, 0, 0], [255, 255, 255]]).apply(image)
    expect([...image.data]).toEqual([128, 128, 128, 255, 128, 128, 128, 255, 0, 0, 0, 255])
  })

  it('부드럽게 이어지는 색을 단계 색으로만 바꾸고 투명도는 그대로 둔다', () => {
    for (const stops of DOT_COLORS) {
      const image = new ImageData(256, 1)
      for (let level = 0; level < 256; level++) image.data.set([level, level, level, level], level * 4)
      new DotSteps(stops).apply(image)
      const allowed = new Set(ramp(stops).map(String))
      const used = new Set(Array.from({ length: 256 }, (_, level) => String([...image.data.slice(level * 4, level * 4 + 3)])))
      expect([...used].filter((color) => !allowed.has(color))).toEqual([])
      expect(used.size).toBe(allowed.size)
      expect(Array.from({ length: 256 }, (_, level) => image.data[level * 4 + 3])).toEqual(Array.from({ length: 256 }, (_, level) => level))
    }
  })

  it('밝기가 바뀌는 동안 두 색의 그림을 겹치고, 칸의 불투명도는 그대로 둔다', () => {
    const box: LayerBox = [0, 0, 100, 100]
    const [painter] = slotPainters(FULL, 'string', 'off', { square: box, wide: box }, 'smooth')
    const alphas = (moment: number) => {
      const [context, laid, kept] = [recorder().context, [] as number[], [] as number[]]
      Object.assign(context, { globalAlpha: 1 })
      const target = new Proxy(context, { get: (object, key: keyof typeof context) => ({
        save: () => { kept.push(object.globalAlpha) }, restore: () => { object.globalAlpha = kept.pop() ?? 1 }, drawImage: () => { laid.push(object.globalAlpha) }
      } as Partial<Record<string, unknown>>)[key] ?? object[key] })
      painter.paint(target, { shade: [[0, 'dark'], [10, 'light']], opacity: 90 }, moment)
      return laid
    }
    const [solid] = alphas(5)
    expect(alphas(5)).toHaveLength(1)
    expect(alphas(15)).toEqual([solid])
    const [under, over] = alphas(10)
    expect(over).toBeCloseTo(solid / 2)
    expect(over + under * (1 - over)).toBeCloseTo(solid)
  })

  it.each(['curtain', 'kurage', 'drift'] as const)('%s: 밝은 바탕에서는 빛 대신 바탕보다 어두운 잉크로 그린다', (view) => {
    painted(view, [7.31], { size: [120, 100], look: { shade: [[0, 'light']], opacity: 90 } })
    const reds = developed[0].filter((_, index) => index % 4 === 0)
    expect(Math.max(...reds)).toBeLessThanOrEqual(0xe9)
    expect(Math.min(...reds)).toBeLessThan(0xe9 - 40)
  })
})
