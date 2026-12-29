import { unzipSync, type UnzipFileInfo } from 'fflate'
import type { ExportSettings, LayoutChoice, LyricWord, PictureCloseup, SceneLayout, ScreenTheme, SmallView, SoundBands, SoundSource, SourceSound, SquareView, VisualizerScene, VisualizerSound, VisualizerStyle, VocalNote, WideView } from '@/lib/api'
import { SLOTS, SMALL_VIEWS, SQUARE_VIEWS, WIDE_VIEWS, type SlotSources } from '@/features/editor/visualizer'
import type { PracticeOptions } from '@/features/practice/engine/practiceEngine'

const FORMAT = 'thebooth-practice'
const LAYOUT_VERSION = 2
const MANIFEST = 'manifest.json'
const MAX_MANIFEST_BYTES = 1024 * 1024
const MAX_TEXT_BYTES = 8 * 1024 * 1024
const MAX_SCENE_BYTES = 32 * 1024 * 1024
const MAX_BANDS = 256
const SAFE_NAME = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/
const IMAGE_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
const RESOLUTIONS = ['1280x720', '1920x1080'] as const
const LAYOUTS = ['tall', 'sheet', 'collage', 'strip', 'gauge', 'scene'] as const satisfies readonly LayoutChoice[]
const SOURCES = ['vocals', 'mr', 'both'] as const satisfies readonly SoundSource[]
const SCREEN_THEMES = ['default', 'terminal', 'rpg'] as const satisfies readonly ScreenTheme[]
const TONES = ['dark', 'light'] as const

export const PRACTICE_FILE_MESSAGES = {
  other: '폰용 연습 파일이 아닙니다.',
  incomplete: '파일이 끝까지 복사되지 않았습니다. 다시 복사해 주세요.',
  broken: '파일이 손상되었습니다. PC에서 다시 저장해 주세요.',
  newer: '더 새로운 버전의 thebooth에서 만든 파일입니다. 앱을 업데이트해 주세요.'
} as const
export type PracticeFileProblem = keyof typeof PRACTICE_FILE_MESSAGES

export class PracticeFileError extends Error {
  constructor(readonly problem: PracticeFileProblem, options?: ErrorOptions) {
    super(PRACTICE_FILE_MESSAGES[problem], options)
    this.name = 'PracticeFileError'
  }
}

type Bytes = Uint8Array<ArrayBuffer>
export interface PracticeSound { data: Bytes; gain: number }
export interface PracticeAudio { sampleRate: number; frames: number; priming: number; mr: PracticeSound; vocals: PracticeSound }
export interface PracticeFont { key: string; family: string; weight: number; version: string; sha256: string }
export type PracticeBackground = { kind: 'solid' } | { kind: 'image' | 'video'; data: Bytes; type: string }
export interface PracticeVisualizer { square: SquareView; wide: WideView; second?: SquareView; third?: SmallView; fourth?: SmallView; fifth?: SmallView; sources?: SlotSources; opacity: number; scene: VisualizerScene }
export interface PracticeFile {
  projectId: string
  title: string
  artist: string | null
  duration: number
  options: PracticeOptions
  guideDb: number
  audio: PracticeAudio
  notes: VocalNote[]
  resolution: ExportSettings['resolution']
  layout: SceneLayout | undefined
  theme?: ScreenTheme
  dots?: boolean
  subtitles: string | null
  themeSubtitles: Partial<Record<VisualizerStyle, string>>
  background: PracticeBackground
  visualizer: PracticeVisualizer | null
  fonts: PracticeFont[]
}

type Fields = Record<string, unknown>
const broken = (): PracticeFileError => new PracticeFileError('broken')

function fields(value: unknown): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw broken()
  return value as Fields
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw broken()
  return value
}
function text(value: unknown): string {
  if (typeof value !== 'string') throw broken()
  return value
}
function number(value: unknown, min = -Infinity, max = Infinity): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw broken()
  return value
}
function whole(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(value)) throw broken()
  return number(value, min, max)
}
function matched(value: unknown, pattern: RegExp): string {
  if (!pattern.test(text(value))) throw broken()
  return text(value)
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  const found = allowed.find((item) => item === value)
  if (found === undefined) throw broken()
  return found
}
function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') throw broken()
  return value
}
function box(value: unknown): [number, number, number, number] {
  const [left, top, right, bottom, ...rest] = list(value).map((item) => number(item))
  if (bottom === undefined || rest.length) throw broken()
  return [left, top, right, bottom]
}
function note(value: unknown): VocalNote {
  const [start, end, midi, ...rest] = list(value).map((item) => number(item, 0))
  if (midi === undefined || rest.length || end < start) throw broken()
  return [start, end, midi]
}
function json(data: Bytes): unknown {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)) }
  catch (cause) { throw new PracticeFileError('broken', { cause }) }
}

function checkEnds(data: Bytes): void {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  // 외부 제약: zip은 로컬 파일 머리(PK\3\4)로 시작하고 중앙 목록의 끝 표지(PK\5\6, 22바이트와 주석)로 끝난다.
  if (data.length >= 4 && view.getUint32(0, true) !== 0x04034b50) throw new PracticeFileError('other')
  const end = data.length - 22
  if (end < 4 || view.getUint32(end, true) !== 0x06054b50) throw new PracticeFileError('incomplete')
}

function isStored({ compression }: UnzipFileInfo): boolean { return compression === 0 }

function unzip(data: Bytes, accept: (entry: UnzipFileInfo) => boolean): Map<string, Bytes> {
  const seen = new Set<string>()
  try {
    const files = unzipSync(data, {
      filter: (entry) => {
        if (seen.has(entry.name) || (isStored(entry) && entry.size !== entry.originalSize)) throw broken()
        seen.add(entry.name)
        return accept(entry)
      }
    })
    return new Map(Object.entries(files).map(([name, content]) => [name, content as Bytes]))
  } catch (cause) {
    throw cause instanceof PracticeFileError ? cause : new PracticeFileError('broken', { cause })
  }
}

function readManifest(data: Bytes): Fields {
  const content = unzip(data, ({ name, originalSize }) => {
    if (name !== MANIFEST) return false
    if (originalSize > MAX_MANIFEST_BYTES) throw broken()
    return true
  }).get(MANIFEST)
  if (!content) throw new PracticeFileError('other')
  const manifest = fields(json(content))
  if (manifest.format !== FORMAT) throw new PracticeFileError('other')
  if (whole(manifest.version, 1) > LAYOUT_VERSION) throw new PracticeFileError('newer')
  return manifest
}

async function sha256(data: Bytes): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('')
}

function textLimits(manifest: Fields): Map<unknown, number> {
  const screen = fields(manifest.screen)
  return new Map([
    [screen.visualizer === null ? null : fields(screen.visualizer).file, MAX_SCENE_BYTES],
    [manifest.notes, MAX_TEXT_BYTES],
    [screen.subtitles, MAX_TEXT_BYTES]
  ])
}

async function readContents(data: Bytes, listed: Fields, texts: Map<unknown, number>): Promise<(name: unknown) => Bytes> {
  const expected = new Map(Object.entries(listed).map(([name, value]) => {
    const { size, sha256: digest } = fields(value)
    return [name, { size: whole(size, 0), digest: matched(digest, /^[0-9a-f]{64}$/) }]
  }))
  let room = data.length
  const files = unzip(data, (entry) => {
    const { name, originalSize } = entry
    if (!SAFE_NAME.test(name)) throw broken()
    if (name === MANIFEST) return false
    if (expected.get(name)?.size !== originalSize) throw broken()
    const limit = texts.get(name)
    if (limit !== undefined) {
      if (originalSize > limit) throw broken()
    } else {
      room -= originalSize
      if (!isStored(entry) || room < 0) throw broken()
    }
    return true
  })
  for (const [name, { size, digest }] of expected) {
    const content = files.get(name)
    if (content?.length !== size || await sha256(content) !== digest) throw broken()
  }
  return (name) => {
    const content = files.get(text(name))
    if (!content) throw broken()
    return content
  }
}

function readBackground(value: Fields, file: (name: unknown) => Bytes): PracticeBackground {
  const kind = oneOf(value.kind, ['solid', 'image', 'video'] as const)
  if (kind === 'solid') return { kind }
  const extension = text(value.file).split('.').at(-1) ?? ''
  const type = kind === 'video' ? 'video/mp4' : IMAGE_TYPES[extension]
  if (!type) throw broken()
  return { kind, data: file(value.file), type }
}

function readCloseup(value: unknown): PictureCloseup {
  const closeup = fields(value)
  const [x, y] = list(closeup.focus)
  return { box: box(closeup.box), zoom: number(closeup.zoom, 1), focus: [number(x, 0, 1), number(y, 0, 1)] }
}

function readLayout(value: unknown): SceneLayout {
  const layout = fields(value)
  const canvas = fields(layout.canvas)
  const color = (style: VisualizerStyle): string => matched(canvas[style], /^#[0-9a-f]{6}$/i)
  return {
    name: oneOf(layout.name, LAYOUTS),
    picture: box(layout.picture),
    canvas: { smooth: color('smooth'), dots: color('dots'), rpg: color('rpg') },
    panels_stay: flag(layout.panels_stay),
    ...(layout.closeup === undefined ? {} : { closeup: readCloseup(layout.closeup) }),
    ...(layout.bare_squares === undefined ? {} : { bare_squares: flag(layout.bare_squares) }),
    ...(layout.ruled === undefined ? {} : { ruled: flag(layout.ruled) }),
    ...(layout.gray_contrast === undefined ? {} : { gray_contrast: number(layout.gray_contrast, 0) })
  }
}

function readSound(value: unknown): VisualizerSound {
  const { beats, ...heard } = fields(value)
  const bytes = (value: unknown): string => {
    const data = matched(value, /^[A-Za-z0-9+/]*={0,2}$/)
    if (data.length % 4 !== 0) throw broken()
    return data
  }
  const packed = (part: unknown) => ({ rate: number(fields(part).rate, 1), data: bytes(fields(part).data) })
  const grid = (part: unknown): SoundBands => ({ ...packed(part), count: whole(fields(part).count, 1, MAX_BANDS) })
  const triple = (item: unknown): [number, number, number] => {
    const [first, second, third] = list(item)
    return [number(first), number(second), number(third)]
  }
  const times = beats === undefined ? [] : list(fields(beats).at).map((at) => number(at))
  if (times.some((at, index) => index > 0 && at <= times[index - 1])) throw broken()
  const measured = (part: unknown): SourceSound => {
    const { bands, wave, levels, pan, stereo, hits, tones } = fields(part)
    return {
      ...(bands === undefined ? {} : { bands: grid(bands) }),
      ...(wave === undefined ? {} : { wave: packed(wave) }),
      ...(levels === undefined ? {} : { levels: grid(levels) }),
      ...(pan === undefined ? {} : { pan: grid(pan) }),
      ...(stereo === undefined ? {} : { stereo: { rate: number(fields(stereo).rate, 1), left: bytes(fields(stereo).left), right: bytes(fields(stereo).right) } }),
      ...(hits === undefined ? {} : { hits: list(hits).map(triple) }),
      ...(tones === undefined ? {} : { tones: list(tones).map(triple) })
    }
  }
  return {
    ...Object.fromEntries(SOURCES.flatMap((source) => heard[source] === undefined ? [] : [[source, measured(heard[source])]])),
    ...(beats === undefined ? {} : { beats: { at: times, first_bar: whole(fields(beats).first_bar, 0, 3) } })
  }
}

function readWord(value: unknown): LyricWord {
  const [start, end, word, line] = list(value)
  return [number(start), number(end), text(word), whole(line, 0)]
}

function readSources(value: unknown): SlotSources {
  const sources = fields(value)
  return Object.fromEntries(SLOTS.flatMap((slot) => slot === 'fifth' && sources.fifth === undefined ? [] : [[slot, oneOf(sources[slot], SOURCES)]]))
}

function readVisualizer(value: unknown, notes: VocalNote[], layout: SceneLayout | undefined, file: (name: unknown) => Bytes): PracticeVisualizer | null {
  if (value === null) return null
  const chosen = fields(value)
  const drawn = fields(json(file(chosen.file)))
  const boxes = fields(drawn.boxes)
  const second = layout !== undefined && (chosen.second !== undefined || boxes.second !== undefined)
  const small = layout !== undefined && boxes.third !== undefined
  const fifth = small && boxes.fifth !== undefined
  return {
    square: oneOf(chosen.square, SQUARE_VIEWS),
    wide: oneOf(chosen.wide, WIDE_VIEWS),
    ...(second ? { second: oneOf(chosen.second, SQUARE_VIEWS) } : {}),
    ...(small ? { third: oneOf(chosen.third, SMALL_VIEWS), fourth: oneOf(chosen.fourth, SMALL_VIEWS) } : {}),
    ...(fifth ? { fifth: oneOf(chosen.fifth, SMALL_VIEWS) } : {}),
    ...(chosen.sources === undefined ? {} : { sources: readSources(chosen.sources) }),
    opacity: number(chosen.opacity, 0, 100),
    scene: {
      notes,
      levels: list(drawn.levels).map((level) => number(level)),
      level_rate: number(drawn.level_rate, 1),
      shade: list(drawn.shade).map((change) => {
        const [at, tone] = list(change)
        return [number(at, 0), oneOf(tone, TONES)]
      }),
      boxes: { square: box(boxes.square), wide: box(boxes.wide), ...(second ? { second: box(boxes.second) } : {}), ...(small ? { third: box(boxes.third), fourth: box(boxes.fourth) } : {}), ...(fifth ? { fifth: box(boxes.fifth) } : {}) },
      ...(drawn.sound === undefined ? {} : { sound: readSound(drawn.sound) }),
      ...(drawn.words === undefined ? {} : { words: list(drawn.words).map(readWord) }),
      ...(layout ? { layout } : {})
    }
  }
}

function readThemeSubtitles(value: unknown, file: (name: unknown) => Bytes): PracticeFile['themeSubtitles'] {
  if (value === undefined) return {}
  return Object.fromEntries(Object.entries(fields(value)).map(([style, name]) => [style, new TextDecoder().decode(file(name))]))
}

function readFont(value: unknown): PracticeFont {
  const font = fields(value)
  return { key: text(font.key), family: text(font.family), weight: whole(font.weight, 1, 1000), version: text(font.version), sha256: matched(font.sha256, /^[0-9a-f]{64}$/) }
}

export async function readPracticeFile(data: Bytes): Promise<PracticeFile> {
  checkEnds(data)
  const manifest = readManifest(data)
  const file = await readContents(data, fields(manifest.files), textLimits(manifest))
  const audio = fields(manifest.audio)
  const practice = fields(manifest.practice)
  const screen = fields(manifest.screen)
  const sound = (value: unknown): PracticeSound => {
    const track = fields(value)
    return { data: file(track.file), gain: number(track.gain, 1) }
  }
  const layout = screen.layout === undefined ? undefined : readLayout(screen.layout)
  const notes = list(json(file(manifest.notes))).map(note)
  return {
    projectId: matched(manifest.project_id, /^[0-9a-f]{32}$/),
    title: text(manifest.title),
    artist: manifest.artist === null ? null : text(manifest.artist),
    duration: number(manifest.duration, 0),
    options: { semitones: whole(practice.semitones, -12, 12), vocals: false, guide: flag(practice.guide) && notes.length > 0 },
    guideDb: number(practice.guide_level_db),
    audio: { sampleRate: whole(audio.sample_rate, 1), frames: whole(audio.frames, 1), priming: whole(audio.priming, 0), mr: sound(audio.mr), vocals: sound(audio.vocals) },
    notes,
    resolution: oneOf(screen.resolution, RESOLUTIONS),
    layout,
    ...(screen.theme === undefined ? {} : { theme: oneOf(screen.theme, SCREEN_THEMES) }),
    ...(screen.dots === undefined ? {} : { dots: flag(screen.dots) }),
    subtitles: screen.subtitles === null ? null : new TextDecoder().decode(file(screen.subtitles)),
    themeSubtitles: readThemeSubtitles(screen.theme_subtitles, file),
    background: readBackground(fields(screen.background), file),
    visualizer: readVisualizer(screen.visualizer, notes, layout, file),
    fonts: list(manifest.fonts).map(readFont)
  }
}

export function decodedStart(decoded: Pick<AudioBuffer, 'length' | 'sampleRate'>, { sampleRate, frames, priming }: Pick<PracticeAudio, 'sampleRate' | 'frames' | 'priming'>): number {
  // 외부 제약: decodeAudioData는 파일이 아니라 AudioContext의 샘플레이트로 바꾼 소리를 돌려준다.
  const ratio = decoded.sampleRate / sampleRate
  // 외부 제약: m4a 편집 목록을 읽지 않는 디코더는 AAC 인코더가 앞에 붙인 샘플까지 돌려주므로 결과가 원래 길이보다 그만큼 길다.
  return decoded.length >= Math.floor((frames + priming) * ratio) ? Math.round(priming * ratio) : 0
}
