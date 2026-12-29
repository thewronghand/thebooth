import { unzipSync, type UnzipFileInfo } from 'fflate'
import type { ExportSettings, SceneLayout, ScreenTheme, VocalNote } from '@/lib/api'
import type { PracticeOptions } from '@/features/practice/engine/practiceEngine'
import { broken, fields, flag, json, list, matched, note, number, oneOf, PracticeFileError, text, whole, type Bytes, type Fields } from './practiceFields'
import { LAYOUTS, readLayout, readPortrait, readThemeSubtitles, readVisualizer, type PracticePortrait, type PracticeVisualizer, type ThemeSubtitles } from './practiceScreen'

export { PRACTICE_FILE_MESSAGES, PracticeFileError, type PracticeFileProblem } from './practiceFields'

const FORMAT = 'thebooth-practice'
const LAYOUT_VERSION = 2
const MANIFEST = 'manifest.json'
const MAX_MANIFEST_BYTES = 1024 * 1024
const MAX_TEXT_BYTES = 8 * 1024 * 1024
const MAX_SCENE_BYTES = 32 * 1024 * 1024
const SAFE_NAME = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/
const IMAGE_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
const RESOLUTIONS = ['1280x720', '1920x1080'] as const
const SCREEN_THEMES = ['default', 'terminal', 'rpg'] as const satisfies readonly ScreenTheme[]

export interface PracticeSound { data: Bytes; gain: number }
export interface PracticeAudio { sampleRate: number; frames: number; priming: number; mr: PracticeSound; vocals: PracticeSound }
export interface PracticeFont { key: string; family: string; weight: number; version: string; sha256: string }
export type PracticeBackground = { kind: 'solid' } | { kind: 'image' | 'video'; data: Bytes; type: string }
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
  themeSubtitles: ThemeSubtitles
  portrait?: PracticePortrait
  background: PracticeBackground
  visualizer: PracticeVisualizer | null
  fonts: PracticeFont[]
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
  const layout = screen.layout === undefined ? undefined : readLayout(screen.layout, LAYOUTS)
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
    ...(screen.portrait === undefined ? {} : { portrait: readPortrait(screen.portrait, notes, file) }),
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
