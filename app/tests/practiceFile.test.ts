import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { decodedStart, PRACTICE_FILE_MESSAGES, readPracticeFile, type PracticeFileProblem } from '@/features/practice/file/practiceFile'
import { CANVAS } from './fixtures/canvasColors'

const STORED = /^(audio|background|subtitles-)/
interface Manifest {
  format: string
  version: number
  practice: Record<string, unknown>
  audio: Record<string, unknown>
  screen: Record<string, unknown>
  notes: string
  files: Record<string, { size: number; sha256: string }>
}
type Files = Record<string, Uint8Array>

const saved = new Uint8Array(readFileSync(resolve('tests/fixtures/practice.boothplay')))
const listed = (content: Uint8Array) => ({ size: content.length, sha256: createHash('sha256').update(content).digest('hex') })

function rebuilt(change: (manifest: Manifest, files: Files) => void): Uint8Array<ArrayBuffer> {
  const { 'manifest.json': raw, ...files } = unzipSync(saved)
  const manifest = JSON.parse(strFromU8(raw)) as Manifest
  change(manifest, files)
  return zipped(files, manifest)
}
function zipped(files: Files, manifest: unknown, stored = STORED): Uint8Array<ArrayBuffer> {
  const entries = Object.entries({ ...files, 'manifest.json': strToU8(JSON.stringify(manifest)) })
  return new Uint8Array(zipSync(Object.fromEntries(entries.map(([name, content]) => [name, [content, { level: stored.test(name) ? 0 : 6 }]]))))
}
async function problemOf(data: Uint8Array<ArrayBuffer>): Promise<PracticeFileProblem | null> {
  const message = await readPracticeFile(data).then(() => null, (reason: unknown) => reason instanceof Error ? reason.message : String(reason))
  return (Object.entries(PRACTICE_FILE_MESSAGES) as [PracticeFileProblem, string][]).find(([, text]) => text === message)?.[0] ?? (message === null ? null : Promise.reject(new Error(message)))
}
function renamed(from: string, to: string): Uint8Array<ArrayBuffer> {
  expect(to).toHaveLength(from.length)
  const data = Buffer.from(saved)
  for (let at = data.indexOf(from); at >= 0; at = data.indexOf(from, at + 1)) data.write(to, at, 'latin1')
  return new Uint8Array(data)
}

describe('PC가 저장한 폰용 연습 파일 읽기', () => {
  it('연습 엔진과 화면이 쓰는 자료를 저장한 그대로 돌려준다', async () => {
    const file = await readPracticeFile(saved)
    expect(file).toMatchObject({
      projectId: '0123456789abcdef0123456789abcdef', title: '종이배 놀이', artist: 'Sample Band', duration: 10,
      options: { semitones: -3, vocals: false, guide: true }, guideDb: -7.5,
      notes: [[6, 6.5, 60], [6.5, 7.25, 64]], resolution: '1280x720'
    })
    expect(file.audio).toMatchObject({ sampleRate: 44100, frames: 441000, priming: 1024, mr: { gain: 1.25 }, vocals: { gain: 1 } })
    expect(strFromU8(file.audio.mr.data)).toBe('mr 자리'.repeat(50))
    expect(strFromU8(file.audio.vocals.data)).toBe('vocals 자리'.repeat(50))
    expect(file.subtitles).toContain('Style: JP,Noto Sans CJK JP,54')
    expect(file.subtitles).toContain('{\\kf')
    expect(file.background).toMatchObject({ kind: 'image', type: 'image/png' })
    expect(file.visualizer).toEqual({
      square: 'radar', wide: 'bars', opacity: 60,
      scene: { notes: file.notes, levels: [0, 0.5, 1], level_rate: 20, shade: [[0, 'dark'], [4.5, 'light']], boxes: { square: [40, 448, 300, 708], wide: [316, 598, 1240, 708] } }
    })
    expect(file.fonts.map(({ key, family, weight, version }) => [key, family, weight, version])).toEqual([
      ['jp', 'Noto Sans CJK JP', 700, '2.004'], ['kr', 'Noto Sans CJK KR', 400, '2.004'], ['kr-bold', 'Noto Sans CJK KR', 700, '2.004'],
      ['mono', 'DejaVu Sans Mono', 400, '2.37'], ['mono-bold', 'DejaVu Sans Mono', 700, '2.37']
    ])
  })

  it('세로 화면을 읽고, 없는 옛 파일도 그대로 열며, 잘못된 값은 거절한다', async () => {
    const old = await readPracticeFile(saved)
    expect(old.portrait).toBeUndefined()
    const data = new Uint8Array(readFileSync(resolve('tests/fixtures/practice-portrait.boothplay')))
    const { portrait, ...rest } = await readPracticeFile(data)
    expect(rest).toEqual(old)
    expect(portrait).toMatchObject({
      layout: { name: 'panel', picture: [312, 94, 692, 404], panels_stay: true },
      visualizer: { square: 'radar', wide: 'bars', second: 'graph', third: 'ring', fourth: 'wave', fifth: 'vector', sixth: 'spectrum' }
    })
    expect(Object.keys(portrait!.subtitles).sort()).toEqual(['dots', 'rpg', 'smooth'])
    expect(Object.keys(portrait!.visualizer!.scene.boxes)).toHaveLength(7)
    const { 'manifest.json': raw, ...files } = unzipSync(data)
    const stored = /^(audio|background|subtitles-|portrait)/
    const changed = (change: (portrait: { layout: Record<string, unknown>; visualizer: unknown }) => void) => {
      const manifest = JSON.parse(strFromU8(raw)) as Manifest
      change(manifest.screen.portrait as { layout: Record<string, unknown>; visualizer: unknown })
      return zipped(files, manifest, stored)
    }
    const plain = await readPracticeFile(changed((screen) => { delete screen.layout.picture; screen.visualizer = null }))
    expect(plain.portrait).toMatchObject({ visualizer: null }); expect(plain.portrait!.layout.picture).toBeUndefined()
    for (const name of ['cinema', 'poster', 'duo', 'twin', 'pillar']) {
      expect((await readPracticeFile(changed((screen) => { screen.layout.name = name }))).portrait!.layout).toMatchObject({ name, picture: [312, 94, 692, 404] })
      expect((await readPracticeFile(changed((screen) => { screen.layout.name = name; delete screen.layout.picture }))).portrait!.layout.picture).toBeUndefined()
    }
    expect(await problemOf(changed((screen) => { screen.layout.name = 'tall' }))).toBe('broken')
  })

  it('세로 칸의 사진·영상과 둘째 그림을 읽고, 자리나 이름이나 종류가 잘못된 값은 거절한다', async () => {
    const data = new Uint8Array(readFileSync(resolve('tests/fixtures/practice-media.boothplay')))
    const { portrait } = await readPracticeFile(data)
    expect(portrait!.layout).toMatchObject({ name: 'duo', closeup: { box: [372, 920, 692, 1200] }, media: { third: [454, 94, 692, 290], closeup: [372, 920, 692, 1200] } })
    expect(Object.entries(portrait!.media).map(([slot, { kind, type }]) => [slot, kind, type])).toEqual([['third', 'image', 'image/png'], ['closeup', 'video', 'video/mp4']])
    const { 'manifest.json': raw, ...files } = unzipSync(data)
    type Screen = { layout: { media: Record<string, unknown> }; media: Record<string, { kind: string; file: string }> }
    const changed = (change: (portrait: Screen) => void) => {
      const manifest = JSON.parse(strFromU8(raw)) as Manifest
      change(manifest.screen.portrait as Screen)
      return zipped(files, manifest, /^(audio|background|subtitles-|portrait)/)
    }
    expect(await problemOf(changed(() => {}))).toBeNull()
    expect(await problemOf(changed((screen) => { screen.media.seventh = screen.media.third }))).toBe('broken')
    expect(await problemOf(changed((screen) => { screen.media.third.kind = 'sound' }))).toBe('broken')
    expect(await problemOf(changed((screen) => { screen.media.third.file = 'portrait-none.png' }))).toBe('broken')
    expect(await problemOf(changed((screen) => { delete screen.layout.media.third }))).toBe('broken')
    expect(await problemOf(changed((screen) => { screen.layout.media.third = [1, 2, 3] }))).toBe('broken')
  })

  it('트래커 색과 배경에서 잰 색을 읽고, 없는 파일은 전과 같으며, 이름이나 값이 잘못되면 거절한다', async () => {
    const data = new Uint8Array(readFileSync(resolve('tests/fixtures/practice-media.boothplay')))
    const old = (await readPracticeFile(data)).portrait!.visualizer!
    expect([old.trackerColors, old.scene.backdrops]).toEqual([undefined, undefined])
    const { 'manifest.json': raw, ...files } = unzipSync(data)
    const paint = { veil: [0.3, 0.5], ink: ['#ff0000', '#0000ff'], strike: ['#00ff00', '#ffffff'] }
    const opened = (colors: unknown, backdrops: unknown) => {
      const manifest = JSON.parse(strFromU8(raw)) as Manifest
      const chosen = (manifest.screen.portrait as { visualizer: { file: string; tracker_colors: unknown } }).visualizer
      chosen.tracker_colors = colors
      const scene = strToU8(JSON.stringify({ ...JSON.parse(strFromU8(files[chosen.file])) as object, backdrops }))
      manifest.files[chosen.file] = listed(scene)
      return zipped({ ...files, [chosen.file]: scene }, manifest, /^(audio|background|subtitles-|portrait)/)
    }
    const backdrop = { rate: 2, dark: paint, light: { veil: [0.25] } }
    const read = (await readPracticeFile(opened({ third: 'auto', fourth: 'pink' }, { third: backdrop }))).portrait!.visualizer!
    expect([read.trackerColors, read.scene.backdrops]).toEqual([{ third: 'auto', fourth: 'pink' }, { third: backdrop }])
    for (const colors of [{ third: 'cyan' }, { wide: 'pink' }, ['pink']]) expect(await problemOf(opened(colors, {}))).toBe('broken')
    for (const wrong of [{ rate: 0 }, { light: { veil: [] } }, { light: { veil: [2] } }, { light: undefined }, { dark: { ...paint, ink: ['#ff0000'] } }, { dark: { ...paint, strike: ['red', 'blue'] } }]) expect(await problemOf(opened({}, { third: { ...backdrop, ...wrong } })), JSON.stringify(wrong)).toBe('broken')
  })

  it('가로 트래커의 배경과 색을 읽고, 없는 옛 파일은 전과 같으며, 자리나 이름이나 종류가 잘못된 값은 거절한다', async () => {
    const data = new Uint8Array(readFileSync(resolve('tests/fixtures/practice-media.boothplay')))
    expect(await readPracticeFile(data)).not.toHaveProperty('backdrops')
    const { 'manifest.json': raw, ...files } = unzipSync(data)
    type Laid = { visualizer: { square: string; tracker_colors: unknown }; media: Record<string, { kind: string; file: string }> }
    const opened = (change: (screen: Laid) => void = () => {}) => {
      const manifest = JSON.parse(strFromU8(raw)) as Manifest
      const screen = manifest.screen as unknown as Laid
      Object.assign(screen.visualizer, { square: 'tracker', tracker_colors: { square: 'auto' } })
      const picture = files['portrait-third.png']
      screen.media = { square: { kind: 'image', file: 'landscape-square.png' } }
      manifest.files['landscape-square.png'] = listed(picture)
      change(screen)
      return zipped({ ...files, 'landscape-square.png': picture }, manifest, /^(audio|background|subtitles-|portrait|landscape)/)
    }
    const file = await readPracticeFile(opened())
    expect(file.backdrops).toMatchObject({ square: { kind: 'image', type: 'image/png' } })
    expect(file.visualizer).toMatchObject({ square: 'tracker', trackerColors: { square: 'auto' } })
    expect(Object.keys(file.portrait!.media)).toEqual(['third', 'closeup'])
    const wrong: ((screen: Laid) => void)[] = [
      (screen) => { screen.visualizer.square = 'radar' },
      (screen) => { screen.media.square.kind = 'sound' },
      (screen) => { screen.media.square.file = 'landscape-none.png' },
      (screen) => { screen.visualizer.tracker_colors = { square: 'cyan' } },
      ...['wide', 'second', 'sixth', 'closeup', 'seventh'].map((slot) => (screen: Laid) => { screen.media[slot] = screen.media.square })
    ]
    for (const change of wrong) expect(await problemOf(opened(change)), String(change)).toBe('broken')
  })

  it('가사·배경·비주얼라이저가 없는 파일과 음표가 없는 파일도 연다', async () => {
    const file = await readPracticeFile(rebuilt((manifest, files) => {
      manifest.screen = { resolution: '1920x1080', subtitles: null, background: { kind: 'solid' }, visualizer: null }
      for (const name of ['subtitles.ass', 'background.png', 'visualizer.json']) { delete files[name]; delete manifest.files[name] }
      files['notes.json'] = strToU8('[]')
      manifest.files['notes.json'] = listed(files['notes.json'])
    }))
    expect(file).toMatchObject({ subtitles: null, background: { kind: 'solid' }, visualizer: null, notes: [], options: { guide: false } })
  })

  it('파일에 적힌 그림체는 보지 않고, 없거나 모르는 값이어도 연다', async () => {
    const styled = (style?: string) => readPracticeFile(rebuilt((manifest) => {
      const visualizer = { ...manifest.screen.visualizer as Record<string, unknown>, style }
      if (style === undefined) delete visualizer.style
      manifest.screen.visualizer = visualizer
    }))
    const { visualizer } = await styled('dots')
    expect(visualizer).not.toBeNull(); expect(visualizer).not.toHaveProperty('style')
    for (const style of [undefined, 'smooth', 'rpg', 'led']) expect((await styled(style)).visualizer).toEqual(visualizer)
  })

  it('곡에서 정한 화면 테마와 도트를 읽고, 모르는 테마는 열지 않는다', async () => {
    const themed = (screen: Record<string, unknown>) => rebuilt((manifest) => { Object.assign(manifest.screen, screen) })
    expect(await readPracticeFile(themed({ theme: 'rpg', dots: false }))).toMatchObject({ theme: 'rpg', dots: false })
    expect(await readPracticeFile(saved)).not.toHaveProperty('theme')
    expect(await problemOf(themed({ theme: 'neon' }))).toBe('broken')
    expect(await readPracticeFile(themed({ theme: 'default', new_theme: 'jelly' }))).toMatchObject({ theme: 'jelly' })
    expect(await readPracticeFile(themed({ theme: 'default', new_theme: 'neon' }))).toMatchObject({ theme: 'default' })
    expect(await problemOf(themed({ dots: 1 }))).toBe('broken')
  })

  it('테마별 자막은 옛 폰 앱이 모르는 파일로 넘길 수 있게 압축하지 않고, 테마 자막이 없는 옛 파일도 연다', async () => {
    const { themeSubtitles, ...rest } = await readPracticeFile(saved)
    expect(Object.keys(themeSubtitles).sort()).toEqual(['dots', 'rpg'])
    const old = await readPracticeFile(rebuilt((manifest, files) => {
      delete manifest.screen.theme_subtitles
      for (const name of ['subtitles-dots.ass', 'subtitles-rpg.ass']) { delete files[name]; delete manifest.files[name] }
    }))
    expect(old).toEqual({ ...rest, themeSubtitles: {} })
    expect(await problemOf(rebuilt((manifest) => { manifest.screen.theme_subtitles = { rpg: 'no.ass' } }))).toBe('broken')
    const { 'manifest.json': raw, ...files } = unzipSync(saved)
    expect(await problemOf(zipped(files, JSON.parse(strFromU8(raw)), /^(audio|background)/))).toBe('broken')
  })

  it('거절 이유마다 문구가 다르다', () => {
    expect(new Set(Object.values(PRACTICE_FILE_MESSAGES)).size).toBe(4)
  })

  it.each([['빈 파일', 0], ['앞부분만', 600], ['마지막 1바이트가 없음', saved.length - 1], ['목록 중간까지', saved.length - 100]])('덜 복사된 파일(%s)은 다시 복사하라고 한다', async (_name, length) => {
    expect(await problemOf(saved.slice(0, length))).toBe('incomplete')
  })
  it('크기만 잡히고 뒤가 0으로 남은 파일도 덜 복사된 파일이다', async () => {
    const data = saved.slice()
    data.fill(0, 2000)
    expect(await problemOf(data)).toBe('incomplete')
  })

  it('소리 1바이트만 바뀌어도 손상으로 거절한다', async () => {
    const data = saved.slice()
    data[Buffer.from(data).indexOf('mr 자리') + 30] ^= 1
    expect(await problemOf(data)).toBe('broken')
  })
  it('압축된 글자 자료나 목록이 깨져도 손상으로 거절한다', async () => {
    for (const name of ['subtitles.ass', 'manifest.json']) {
      const data = saved.slice()
      const at = Buffer.from(data).indexOf(name) + name.length
      data.fill(0xff, at + 10, at + 60)
      expect(await problemOf(data), name).toBe('broken')
    }
  })
  it('목록에 적힌 파일이 빠지거나 크기가 다르거나 목록에 없는 파일이 있으면 거절한다', async () => {
    expect(await problemOf(rebuilt((_manifest, files) => { delete files['audio/vocals.m4a'] }))).toBe('broken')
    expect(await problemOf(rebuilt((manifest) => { manifest.files['notes.json'].size += 1 }))).toBe('broken')
    expect(await problemOf(rebuilt((_manifest, files) => { files['extra.bin'] = strToU8('x') }))).toBe('broken')
    expect(await problemOf(rebuilt((manifest) => { manifest.notes = 'no.json' }))).toBe('broken')
  })
  it('값이 형식과 다르면 거절한다', async () => {
    expect(await problemOf(rebuilt((manifest) => { manifest.practice.semitones = 13 }))).toBe('broken')
    expect(await problemOf(rebuilt((manifest) => { manifest.audio.frames = '441000' }))).toBe('broken')
    expect(await problemOf(rebuilt((manifest) => { manifest.screen.background = { kind: 'image', file: 'notes.json' } }))).toBe('broken')
  })

  it.each(['../io/mr.m4a', '/udio/mr.m4a', 'audio\\mr.m4a', 'c:dio/mr.m4a', 'audio/../4.a', 'audio//r.m4a'])('밖으로 나가는 이름(%s)은 목록에 있어도 거절한다', async (name) => {
    expect(await problemOf(rebuilt((manifest, files) => {
      files[name] = files['audio/mr.m4a']
      manifest.files[name] = manifest.files['audio/mr.m4a']
    }))).toBe('broken')
  })
  it('같은 이름이 두 번 들어 있으면 거절한다', async () => {
    const twice = rebuilt((_manifest, files) => { files['audio/mx.m4a'] = files['audio/mr.m4a'] })
    const data = Buffer.from(twice)
    for (let at = data.indexOf('audio/mx'); at >= 0; at = data.indexOf('audio/mx', at + 1)) data.write('audio/mr', at)
    expect(await problemOf(new Uint8Array(data))).toBe('broken')
    expect(await problemOf(renamed('audio/mr.m4a', 'audio/mx.m4a'))).toBe('broken')
  })

  it('글자 자료는 하나에 8MB까지만 풀고, 2시간 곡의 크기는 받는다', async () => {
    const withNotes = (bytes: number) => rebuilt((manifest, files) => {
      files['notes.json'] = strToU8(`[]${' '.repeat(bytes - 2)}`)
      manifest.files['notes.json'] = listed(files['notes.json'])
    })
    expect(await problemOf(withNotes(8 * 1024 * 1024 + 1))).toBe('broken')
    expect(await problemOf(withNotes(8 * 1024 * 1024))).toBeNull()
  })
  it('소리와 배경은 압축되어 있으면 크기와 내용이 맞아도 풀지 않는다', async () => {
    const { 'manifest.json': raw, ...files } = unzipSync(saved)
    const manifest: unknown = JSON.parse(strFromU8(raw))
    expect(await problemOf(zipped(files, manifest))).toBeNull()
    expect(await problemOf(zipped(files, manifest, /^(background|subtitles-)/))).toBe('broken')
    expect(await problemOf(zipped(files, manifest, /^(audio|subtitles-)/))).toBe('broken')
  })
  it('여러 이름이 같은 자료를 겹쳐 가리켜 파일보다 커지면 거절한다', async () => {
    const copies = Array.from({ length: 20 }, (_value, index) => `audio/x${index + 10}.m4a`)
    const data = rebuilt((manifest, files) => {
      files['audio/mr.m4a'] = new Uint8Array(20_000)
      for (const name of ['audio/mr.m4a', ...copies]) manifest.files[name] = listed(files['audio/mr.m4a'])
      for (const name of copies) files[name] = new Uint8Array(0)
    })
    const view = new DataView(data.buffer)
    const end = data.length - 22
    const entries: { name: string; at: number }[] = []
    for (let at = view.getUint32(end + 16, true); at < end; at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)) {
      entries.push({ name: strFromU8(data.slice(at + 46, at + 46 + view.getUint16(at + 28, true))), at })
    }
    const source = entries.find(({ name }) => name === 'audio/mr.m4a')
    for (const { name, at } of entries) {
      if (!source || !copies.includes(name)) continue
      for (const field of [16, 20, 24, 42]) view.setUint32(at + field, view.getUint32(source.at + field, true), true)
    }
    expect(Object.values(unzipSync(data)).filter((content) => content.length === 20_000)).toHaveLength(21)
    expect(await problemOf(data)).toBe('broken')
  })

  it('더 새로운 버전은 내용이 낯설어도 업데이트하라고 한다', async () => {
    expect(await problemOf(rebuilt((manifest, files) => {
      manifest.version = 3
      manifest.screen = {}
      files['새 자료'] = strToU8('x')
    }))).toBe('newer')
  })
  const tallLayout = { name: 'tall', picture: [28, 28, 268, 636], canvas: CANVAS, panels_stay: true }
  const second = [962, 346, 1252, 636]
  const SOUND = { both: { bands: { rate: 30, count: 1, data: 'AP8=' }, wave: { rate: 2000, data: 'gIA=' } }, vocals: { wave: { rate: 2000, data: 'gIA=' } }, beats: { at: [-0.1, 0.4], first_bar: 2 } }
  const tallFile = (layout: unknown = tallLayout) => rebuilt((manifest, files) => {
    manifest.version = 2
    manifest.screen.layout = layout
    manifest.screen.visualizer = { ...manifest.screen.visualizer as Record<string, unknown>, second: 'graph' }
    const drawn = JSON.parse(strFromU8(files['visualizer.json'])) as { boxes: Record<string, unknown> }
    drawn.boxes.second = second
    files['visualizer.json'] = strToU8(JSON.stringify(drawn))
    manifest.files['visualizer.json'] = listed(files['visualizer.json'])
  })
  it('버전 2는 세로 그림 레이아웃과 세 번째 칸을 읽고, 버전 1은 레이아웃 없이 읽는다', async () => {
    const file = await readPracticeFile(tallFile())
    expect(file.layout).toEqual(tallLayout)
    expect(file.visualizer).toMatchObject({ square: 'radar', second: 'graph', wide: 'bars', scene: { layout: tallLayout, boxes: { second } } })
    expect((await readPracticeFile(tallFile({ ...tallLayout, name: 'sheet' }))).layout?.name).toBe('sheet')
    const { smooth, dots, rpg } = CANVAS
    expect((await readPracticeFile(tallFile({ ...tallLayout, canvas: { smooth, dots, rpg } }))).layout?.canvas).toMatchObject({ dots, rpg, synth: smooth, riso: smooth })
    const collage = { ...tallLayout, name: 'collage', closeup: { box: [28, 268, 148, 636], zoom: 1.7, focus: [0.8, 0.85] } }
    expect((await readPracticeFile(tallFile({ ...collage, bare_squares: true }))).layout).toEqual(collage)
    const strip = { ...tallLayout, name: 'strip', ruled: true, gray_contrast: 1.15 }
    expect((await readPracticeFile(tallFile(strip))).layout).toEqual(strip)
    const old = await readPracticeFile(saved)
    expect(old.layout).toBeUndefined()
    expect(old.visualizer).not.toHaveProperty('second')
    expect(old.visualizer?.scene).not.toHaveProperty('layout')
  })
  it('외곽선을 끈 칸을 읽고, 정하지 않은 파일에는 만들지 않으며, 모르는 칸은 거절한다', async () => {
    const chosen = (off: unknown) => rebuilt((manifest) => { manifest.version = 2; manifest.screen.visualizer = { ...manifest.screen.visualizer as Record<string, unknown>, outlines_off: off } })
    expect((await readPracticeFile(chosen(['square', 'wide']))).visualizer?.outlinesOff).toEqual(['square', 'wide'])
    expect((await readPracticeFile(saved)).visualizer).not.toHaveProperty('outlinesOff')
    expect(await problemOf(chosen(['title']))).toBe('broken')
  })
  const SOURCES = { square: 'both', second: 'both', third: 'vocals', fourth: 'both' }
  const soundFile = (change: (drawn: Record<string, unknown>) => void = () => {}, sources: unknown = SOURCES) => rebuilt((manifest, files) => {
    manifest.version = 2
    manifest.screen.layout = { ...tallLayout, name: 'collage' }
    manifest.screen.visualizer = { ...manifest.screen.visualizer as Record<string, unknown>, square: 'ring', second: 'graph', third: 'wave', fourth: 'off', sources }
    const drawn = JSON.parse(strFromU8(files['visualizer.json'])) as Record<string, unknown>
    drawn.boxes = { ...drawn.boxes as Record<string, unknown>, second, third: second, fourth: second }
    drawn.sound = SOUND
    change(drawn)
    files['visualizer.json'] = strToU8(JSON.stringify(drawn))
    manifest.files['visualizer.json'] = listed(files['visualizer.json'])
  })
  it('작은 두 칸과 반주에서 잰 값을 읽는다', async () => {
    const { visualizer } = await readPracticeFile(soundFile())
    expect(visualizer).toMatchObject({ square: 'ring', second: 'graph', third: 'wave', fourth: 'off', sources: SOURCES, scene: { sound: SOUND, boxes: { third: second, fourth: second } } })
    expect((await readPracticeFile(tallFile())).visualizer).not.toHaveProperty('third')
    expect(await problemOf(soundFile(undefined, { ...SOURCES, third: 'drums' }))).toBe('broken')
  })
  it('계기 가득의 작은 세 칸을 읽고, 다섯째 칸이 없는 파일에는 만들지 않는다', async () => {
    const sources = { ...SOURCES, fifth: 'mr' }
    const gauge = (fifth: unknown, from: unknown = sources) => rebuilt((manifest, files) => {
      manifest.version = 2
      manifest.screen.layout = { ...tallLayout, name: 'gauge' }
      manifest.screen.visualizer = { ...manifest.screen.visualizer as Record<string, unknown>, second: 'ring', third: 'ridge', fourth: 'spectrum', fifth, sources: from }
      const drawn = JSON.parse(strFromU8(files['visualizer.json'])) as Record<string, unknown>
      drawn.boxes = { ...drawn.boxes as Record<string, unknown>, second, third: second, fourth: second, fifth: second }
      files['visualizer.json'] = strToU8(JSON.stringify(drawn))
      manifest.files['visualizer.json'] = listed(files['visualizer.json'])
    })
    const file = await readPracticeFile(gauge('plexus'))
    expect(file.layout?.name).toBe('gauge')
    expect(file.visualizer).toMatchObject({ third: 'ridge', fourth: 'spectrum', fifth: 'plexus', sources, scene: { boxes: { fifth: second } } })
    expect((await readPracticeFile(soundFile())).visualizer).not.toHaveProperty('fifth')
    expect(await problemOf(gauge('radar'))).toBe('broken')
    expect(await problemOf(gauge('plexus', { ...sources, fifth: 'drums' }))).toBe('broken')
  })
  it('그림 크게는 둘째 네모 칸 없이 작은 두 칸만 읽는다', async () => {
    const scene = (third: unknown, extra: Record<string, unknown> = {}) => rebuilt((manifest, files) => {
      manifest.version = 2
      manifest.screen.layout = { ...tallLayout, name: 'scene' }
      manifest.screen.visualizer = { ...manifest.screen.visualizer as Record<string, unknown>, third, fourth: 'ring', ...extra }
      const drawn = JSON.parse(strFromU8(files['visualizer.json'])) as Record<string, unknown>
      drawn.boxes = { ...drawn.boxes as Record<string, unknown>, third: second, fourth: second }
      files['visualizer.json'] = strToU8(JSON.stringify(drawn))
      manifest.files['visualizer.json'] = listed(files['visualizer.json'])
    })
    const file = await readPracticeFile(scene('spectrum'))
    expect(file.layout?.name).toBe('scene')
    expect(file.visualizer).toMatchObject({ third: 'spectrum', fourth: 'ring', scene: { boxes: { third: second, fourth: second } } })
    expect(file.visualizer).not.toHaveProperty('second')
    expect(file.visualizer?.scene.boxes).not.toHaveProperty('second')
    expect(await problemOf(scene('radar'))).toBe('broken')
    expect(await problemOf(scene('spectrum', { second: 'graph' }))).toBe('broken')
  })
  it('새 그림이 쓰는 소리와 가사 낱말을 읽고, 잘못된 값은 거절한다', async () => {
    const grid = { rate: 30, count: 48, data: 'AAAA' }
    const heard = { levels: grid, pan: grid, stereo: { rate: 2500, left: 'AAAA', right: 'gICA' }, hits: [[0.5, 1, 0.4]] }
    const sound = { beats: { at: [0, 0.5], first_bar: 0 }, mr: { ...heard, tones: [[0, 0.5, 60]] }, vocals: heard }
    const words = [[0.5, 1, '작은', 0], [1, 1.5, '불빛', 0]]
    const withData = (change: Record<string, unknown>) => soundFile((drawn) => { Object.assign(drawn, { sound, words }, change) })
    expect((await readPracticeFile(withData({}))).visualizer?.scene).toMatchObject({ sound, words })
    for (const mr of [{ hits: [[0.5, 1]] }, { tones: [['a', 1, 60]] }, { stereo: { rate: 2500, left: 'AAAA' } }, { levels: { rate: 30, data: '' } }, { pan: { ...grid, data: 'A' } }]) expect(await problemOf(withData({ sound: { mr } }))).toBe('broken')
    for (const word of [[0.5, 1, '작은'], [0.5, 1, 3, 0], [0.5, 1, '작은', -1]]) expect(await problemOf(withData({ words: [word] }))).toBe('broken')
  })
  it('레이아웃 없이 새 그림만 담은 버전 2도 읽는다', async () => {
    const file = await readPracticeFile(rebuilt((manifest) => {
      manifest.version = 2
      manifest.screen.visualizer = { ...manifest.screen.visualizer as Record<string, unknown>, square: 'spectrum' }
    }))
    expect([file.layout, file.visualizer?.square]).toEqual([undefined, 'spectrum'])
  })
  it('한 시간 곡의 파형도 받고, 비주얼라이저 자료가 32MB를 넘으면 거절한다', async () => {
    const withWave = (minutes: number) => soundFile((drawn) => { drawn.sound = { mr: { wave: { rate: 2000, data: 'gICA'.repeat(minutes * 60 * 2000 / 3) } } } })
    expect(await problemOf(withWave(60))).toBeNull()
    expect(await problemOf(withWave(240))).toBe('broken')
  })
  it.each([['글이 아닌 파형', { vocals: { wave: { rate: 2000, data: 3 } } }], ['잘못된 마디 자리', { beats: { at: [0], first_bar: 4 } }], ['없는 높이 수', { mr: { bands: { rate: 30, data: '' } } }], ['너무 많은 높이', { both: { bands: { rate: 30, count: 1e9, data: '' } } }], ['끝이 잘린 파형', { both: { wave: { rate: 2000, data: 'AAAAA' } } }], ['거꾸로 가는 박', { beats: { at: [1, 0.5], first_bar: 0 } }], ['겹친 박', { beats: { at: [1, 1], first_bar: 0 } }]])('반주에서 잰 값이 잘못되면 손상된 파일이라고 한다: %s', async (_name, sound) => {
    expect(await problemOf(soundFile((drawn) => { drawn.sound = sound }))).toBe('broken')
  })
  it('버전 2의 비주얼라이저가 없는 곡도 레이아웃을 읽는다', async () => {
    const file = await readPracticeFile(rebuilt((manifest, files) => {
      manifest.version = 2
      manifest.screen = { ...manifest.screen, layout: tallLayout, visualizer: null }
      delete files['visualizer.json']; delete manifest.files['visualizer.json']
    }))
    expect(file).toMatchObject({ layout: tallLayout, visualizer: null })
  })
  it.each([['모르는 이름', { ...tallLayout, name: 'wide' }], ['색이 아닌 바탕', { ...tallLayout, canvas: { ...tallLayout.canvas, rpg: 'url(x)' } }], ['레이아웃 없음', null], ['화면 밖을 붙든 확대', { ...tallLayout, closeup: { box: [28, 268, 148, 636], zoom: 1.7, focus: [2, 0] } }], ['숫자가 아닌 대비', { ...tallLayout, gray_contrast: '1) url(x' }]])('버전 2의 레이아웃이 잘못되면 손상된 파일이라고 한다: %s', async (_name, layout) => {
    expect(await problemOf(tallFile(layout))).toBe('broken')
  })
  it('다른 파일과 다른 zip은 연습 파일이 아니라고 한다', async () => {
    expect(await problemOf(new Uint8Array(strToU8('노래가 아닌 글 파일입니다. 아무 내용이나 적었습니다.')))).toBe('other')
    expect(await problemOf(new Uint8Array(zipSync({ 'a.txt': strToU8('x') })))).toBe('other')
    expect(await problemOf(rebuilt((manifest) => { manifest.format = 'thebooth-project' }))).toBe('other')
  })
})

describe('디코더가 돌려준 소리의 시작', () => {
  const audio = { sampleRate: 44100, frames: 352937, priming: 1024 }
  it.each([
    { name: '편집 목록을 읽은 결과', decoded: 352937, start: 0 },
    { name: '뒤 채움만 남은 결과', decoded: 352937 + 1023, start: 0 },
    { name: '앞 채움까지 남은 결과', decoded: 352937 + 1024, start: 1024 },
    { name: '앞뒤 채움이 모두 남은 결과', decoded: 354304, start: 1024 }
  ])('$name($decoded)은 $start부터 쓴다', ({ decoded, start }) => {
    expect(decodedStart({ length: decoded, sampleRate: 44100 }, audio)).toBe(start)
  })
  it.each([
    { name: '편집 목록을 읽은 결과', decoded: 352937, start: 0 },
    { name: '앞 채움까지 남은 결과', decoded: 352937 + 1024, start: 1115 },
    { name: '앞뒤 채움이 모두 남은 결과', decoded: 354304, start: 1115 }
  ])('48kHz로 바뀐 길이에서도 시작을 맞힌다: $name', ({ decoded, start }) => {
    for (const round of [Math.floor, Math.ceil]) expect(decodedStart({ length: round(decoded * 48000 / 44100), sampleRate: 48000 }, audio)).toBe(start)
  })
  it('낮은 샘플레이트에서도 앞 채움을 찾는다', () => {
    expect(decodedStart({ length: Math.floor((352937 + 1024) / 2), sampleRate: 22050 }, audio)).toBe(512)
  })
})
