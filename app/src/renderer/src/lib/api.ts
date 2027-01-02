import type { AnyLayout, ExportDefaults, ExportFormat, Gender, JobSnapshot, LyricsEditorState, MediaSlot, PortraitDefaults, Responses, Song, TasteGains, TimingProblem, TrackerColors, Variant, VisualizerFrameSpec, VocalNote } from './apiTypes'
import { holdEngine } from './engineWrites'
import { noteCancelledJob, noteStartedJob } from './startedJobs'

export type * from './apiTypes'

export type JobStatus = JobSnapshot['status']
export type VideoBackground = NonNullable<ExportDefaults['background']>
export type BoxTone = NonNullable<ExportDefaults['box_tone']>
export type SquareView = VisualizerFrameSpec['square_view']
export type SmallView = NonNullable<VisualizerFrameSpec['third_view']>
export type SoundSource = VisualizerFrameSpec['square_source']
export type SlotName = 'square' | 'second' | 'third' | 'fourth' | 'fifth' | 'sixth'
export type WideView = VisualizerFrameSpec['wide_view']
export type LayoutChoice = NonNullable<ExportDefaults['layout']>
export type ExportTrack = NonNullable<ExportDefaults['tracks']>[number]
export type VisualizerStyle = VisualizerFrameSpec['style']
export type ScreenTheme = NonNullable<ExportDefaults['screen_theme']>
export type LyricsFormat = LyricsEditorState['format']
export type TasteKind = keyof TasteGains
export interface ExportSettings {
  formats: ExportFormat[]
  variants: Variant[]
  guide: boolean
  guide_level_db: number
  tracks: ExportTrack[]
  output_dir: string
  output_dir_picked?: boolean
  file_name?: string | null
  resolution: ExportDefaults['resolution']
  background?: VideoBackground | null
  box?: boolean | null
  box_opacity: number
  lyrics?: boolean | null
  ruby?: boolean | null
  title_card?: { seconds: number } | null
  countdown?: { min_gap: number } | null
  pitch_bars?: boolean
  square_view?: SquareView
  wide_view?: WideView
  box_tone?: BoxTone
  layout?: LayoutChoice | null
  second_view?: SquareView | null
  third_view?: SmallView | null
  fourth_view?: SmallView | null
  fifth_view?: SmallView | null
  square_source?: SoundSource | null
  second_source?: SoundSource | null
  third_source?: SoundSource | null
  fourth_source?: SoundSource | null
  fifth_source?: SoundSource | null
  lyric_scale?: number | null
  outlines_off?: ExportDefaults['outlines_off'] | null
  screen_theme?: ScreenTheme | null
  screen_dots?: boolean | null
  tracker_colors?: TrackerColors | null
  portrait?: PortraitDefaults | null
}
export type MediaScreen = 'portrait' | 'landscape'
export type Orientation = 'landscape' | 'portrait'
export interface ExportRequest extends ExportSettings { visualizer_style: VisualizerStyle; orientation: Orientation }
export type ScreenSettingsPatch = Partial<Pick<ExportSettings, 'resolution' | 'background' | 'box' | 'box_opacity' | 'box_tone' | 'ruby' | 'title_card' | 'countdown' | 'pitch_bars' | 'square_view' | 'wide_view' | 'layout' | 'second_view' | 'third_view' | 'fourth_view' | 'fifth_view' | Exclude<SourceField, 'sixth_source'> | 'lyric_scale' | 'outlines_off' | 'screen_theme' | 'screen_dots' | 'tracker_colors' | 'portrait' | 'guide_level_db' | 'guide'>>
export type SourceField = `${SlotName}_source`
export type SourceQuery = Partial<Record<SourceField, SoundSource>>
export interface VisualizerSceneQuery extends SourceQuery { square_view: SquareView; wide_view: WideView; second_view?: SquareView; third_view?: SmallView; fourth_view?: SmallView; fifth_view?: SmallView; sixth_view?: SmallView; layout?: AnyLayout; box_tone?: BoxTone; background?: VideoBackground }
export interface PreviewKeyRequest { semitones: number; gender: Gender; start: number; duration: number; tracks?: ExportTrack[]; guide: boolean; guide_db: number }
export interface PlaybackData { data: ArrayBuffer; gain: number; reduction?: number }
export type WaveformKind = 'vocals' | 'mr' | 'original'
export interface TimingUpdate { index: number; span?: [number, number]; chars?: [number, number][] }
export type FlattenStrength = 'none' | 'light' | 'normal' | 'strong'
export interface FlattenRequest { notes: VocalNote[]; ranges: [number, number][] | null; strength: FlattenStrength; lyrics: [text: string, starts: number[]][] }
export interface RecordedTake { frame: number; frames: number; position: number; semitones: number }
export interface OpenProjectOptions { relink?: string; on_conflict?: 'keep_workspace' | 'use_file'; defer_video?: boolean }

export class ApiError extends Error {
  constructor(public readonly status: number, message: string, public readonly problems: TimingProblem[] = [], public readonly body: unknown = null) {
    super(message)
    this.name = 'ApiError'
  }
}

export class NetworkError extends Error {
  constructor(cause: unknown) {
    super('처리 엔진에 연결할 수 없습니다.', { cause })
    this.name = 'NetworkError'
  }
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError || error instanceof NetworkError ? error.message : fallback
}

interface ApiOptions {
  baseUrl: string
  token: string
}

type PathName<Path extends string> = Path extends `${string}{${infer Name}}${infer Rest}` ? Name | PathName<Rest> : never
interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined>
  json?: unknown
  bytes?: Uint8Array<ArrayBuffer>
  signal?: AbortSignal
}

const recordingPath = (id: string, recording: string) => `/songs/${encodeURIComponent(id)}/recordings/${encodeURIComponent(recording)}`

function requestBody({ json, bytes }: RequestOptions): RequestInit {
  if (bytes) return { headers: { 'Content-Type': 'application/octet-stream' }, body: bytes }
  if (json !== undefined) return { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json) }
  return {}
}

function createTransport({ baseUrl, token }: ApiOptions) {
  async function responseFor(path: string, options: RequestInit = {}): Promise<Response> {
    let response: Response
    try {
      response = await fetch(new URL(path, baseUrl), {
        ...options,
        headers: { ...options.headers, Authorization: `Bearer ${token}` }
      })
    } catch (error) {
      throw new NetworkError(error)
    }
    if (!response.ok) {
      let message = '요청을 처리하지 못했습니다.'
      let problems: TimingProblem[] = []
      const body: unknown = await response.json().catch(() => null)
      if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') message = body.error
      if (typeof body === 'object' && body !== null && 'problems' in body && Array.isArray(body.problems)) {
        problems = body.problems.filter((item: unknown): item is TimingProblem => typeof item === 'object' && item !== null && 'index' in item && typeof item.index === 'number' && 'level' in item && (item.level === 'error' || item.level === 'warning') && 'code' in item && typeof item.code === 'string' && 'message' in item && typeof item.message === 'string')
      }
      throw new ApiError(response.status, message, problems, body)
    }
    return response
  }
  async function request<Route extends keyof Responses>(route: Route, names: Record<PathName<Route>, string>, options: RequestOptions = {}): Promise<Responses[Route]> {
    const [method, template] = route.split(' ')
    const path = Object.entries<string>(names).reduce((text, [name, value]) => text.replace(`{${name}}`, () => encodeURIComponent(value)), template)
    const query = Object.entries(options.query ?? {}).flatMap(([name, value]) => value === undefined ? [] : [[name, String(value)]])
    const search = query.length ? `?${new URLSearchParams(query).toString()}` : ''
    const release = method === 'GET' ? null : holdEngine()
    try {
      const value = await (await responseFor(`${path}${search}`, { method, signal: options.signal, ...requestBody(options) })).json() as Responses[Route]
      if (method === 'POST' && typeof value === 'object' && value !== null && 'job_id' in value && typeof value.job_id === 'string') noteStartedJob({ baseUrl, token }, value.job_id)
      return value
    } finally { release?.() }
  }
  function mediaUrl(path: string): string {
    const url = new URL(path, baseUrl)
    url.searchParams.set('token', token)
    return url.toString()
  }
  return { responseFor, request, mediaUrl }
}
type Transport = ReturnType<typeof createTransport>

async function playbackData(response: Response, preview = false): Promise<PlaybackData> {
  const gain = Number(response.headers.get('X-Thebooth-Gain'))
  if (!Number.isFinite(gain) || gain < 1) throw new Error('재생 음량 정보를 읽을 수 없습니다.')
  const value = response.headers.get('X-Thebooth-Reduction')
  const reduction = value === null ? undefined : Number(value)
  if (preview && (reduction === undefined || !Number.isFinite(reduction) || reduction > 0)) throw new Error('키 미리듣기 음량 정보를 읽을 수 없습니다.')
  return { data: await response.arrayBuffer(), gain, reduction }
}

const engineApi = ({ request, responseFor, mediaUrl }: Transport) => ({
  health: () => request('GET /health', {}),
  listModels: () => request('GET /models', {}),
  pullModel: (id: string, options: { force?: boolean } = {}) => request('POST /models/{model_id}/pull', { model_id: id }, { query: { force: options.force || undefined } }),
  deleteModel: (id: string) => request('DELETE /models/{model_id}', { model_id: id }),
  listJobs: () => request('GET /jobs', {}),
  getJob: (id: string) => request('GET /jobs/{job_id}', { job_id: id }),
  cancelJob: async (id: string) => {
    const accepted = await request('POST /jobs/{job_id}/cancel', { job_id: id })
    noteCancelledJob(id)
    return accepted
  },
  eventsUrl: (id: string) => mediaUrl(`/jobs/${encodeURIComponent(id)}/events`),
  getFonts: () => request('GET /fonts', {}),
  getFont: async (key: string) => new Uint8Array(await (await responseFor(`/fonts/${encodeURIComponent(key)}`)).arrayBuffer())
})

const projectApi = ({ request }: Transport) => ({
  addSong: (sourcePath: string, title?: string) => request('POST /songs', {}, { json: { source_path: sourcePath, title } }),
  createProject: () => request('POST /songs', {}, { json: {} }),
  setSource: (id: string, path: string) => request('PUT /songs/{song_id}/source', { song_id: id }, { json: { path } }),
  openProject: (path: string, options: OpenProjectOptions = {}) => request('POST /projects/open', {}, { json: { path, ...options } }),
  saveProject: (songId: string, path: string) => request('POST /projects/save', {}, { json: { song_id: songId, path } }),
  recentProjects: () => request('GET /projects/recent', {}),
  removeRecentProject: (path: string) => request('POST /projects/recent/remove', {}, { json: { path } }),
  legacySongs: () => request('GET /projects/legacy', {}),
  migrateSong: (songId: string, directory: string) => request('POST /projects/migrate', {}, { json: { song_id: songId, directory } }),
  probeFolder: (directory: string) => request('POST /fs/probe', {}, { json: { directory } })
})

const songApi = ({ request }: Transport) => ({
  getSong: (id: string) => request('GET /songs/{song_id}', { song_id: id }),
  updateSong: (id: string, body: { title?: string; artist?: string | null; make_settings?: Partial<Song['make_settings']>; export_defaults?: ScreenSettingsPatch; mixer_key?: Variant }) => request('PATCH /songs/{song_id}', { song_id: id }, { json: body }),
  deleteSong: (id: string) => request('DELETE /songs/{song_id}', { song_id: id }),
  setBackground: (id: string, imagePath: string) => request('PUT /songs/{song_id}/background', { song_id: id }, { json: { image_path: imagePath } }),
  deleteBackground: (id: string) => request('DELETE /songs/{song_id}/background', { song_id: id }),
  setSlotMedia: (id: string, slot: MediaSlot, path: string, screen: MediaScreen) => request('PUT /songs/{song_id}/slots/{slot}', { song_id: id, slot }, { json: { path }, query: { screen } }),
  deleteSlotMedia: (id: string, slot: MediaSlot, screen: MediaScreen) => request('DELETE /songs/{song_id}/slots/{slot}', { song_id: id, slot }, { query: { screen } }),
  prepareSong: (id: string) => request('POST /songs/{song_id}/prepare', { song_id: id }),
  makeSong: (id: string) => request('POST /songs/{song_id}/make', { song_id: id }),
  exportSong: (id: string, body: ExportRequest) => request('POST /songs/{song_id}/export', { song_id: id }, { json: body }),
  estimateExport: (id: string, body: ExportRequest, signal?: AbortSignal) => request('POST /songs/{song_id}/export/estimate', { song_id: id }, { json: body, signal })
})

const lyricsApi = ({ request }: Transport) => ({
  parseLyrics: (text: string, language: string, ruby = false, format: LyricsFormat = 'auto') => request('POST /lyrics/parse', {}, { json: { text, language, ruby, format } }),
  readLyricsFile: (path: string) => request('POST /lyrics/read', {}, { json: { path } }),
  getLyricsEditor: (id: string) => request('GET /songs/{song_id}/lyrics/editor', { song_id: id }),
  saveLyricsEditor: (id: string, body: LyricsEditorState) => request('PUT /songs/{song_id}/lyrics/editor', { song_id: id }, { json: body }),
  getEditorTiming: (id: string) => request('GET /songs/{song_id}/timing', { song_id: id }),
  saveTimingBlocks: (id: string, blocks: TimingUpdate[]) => request('PUT /songs/{song_id}/timing', { song_id: id }, { json: { blocks } })
})

const soundApi = ({ request, responseFor, mediaUrl }: Transport) => ({
  getWaveform: (id: string, points = 1200, kind: WaveformKind = 'vocals') => request('GET /songs/{song_id}/waveform', { song_id: id }, { query: { points, kind: kind === 'vocals' ? undefined : kind } }),
  getWaveformRange: async (id: string, start: number, end: number, points: number) => {
    const wave = await request('GET /songs/{song_id}/waveform', { song_id: id }, { query: { start, end, points } })
    if (!('start' in wave)) throw new Error('파형 구간을 읽을 수 없습니다.')
    return wave
  },
  getNotes: (id: string, signal?: AbortSignal) => request('GET /songs/{song_id}/notes', { song_id: id }, { signal }),
  saveNotes: (id: string, notes: VocalNote[] | null) => request('PUT /songs/{song_id}/notes', { song_id: id }, { json: { notes } }),
  flattenNotes: (id: string, body: FlattenRequest, signal?: AbortSignal) => request('POST /songs/{song_id}/notes/flatten', { song_id: id }, { json: body, signal }),
  audioUrl: (id: string, kind: 'mix' | 'vocals') => mediaUrl(`/songs/${encodeURIComponent(id)}/audio?kind=${kind}`),
  mixerTrack: async (id: string, kind: 'mr' | 'vocals' | 'guide' | 'original', signal?: AbortSignal, semitones = 0) => playbackData(await responseFor(`/songs/${encodeURIComponent(id)}/audio?kind=${kind}&scaled=true${semitones ? `&semitones=${semitones}` : ''}`, { signal })),
  previewPeak: (id: string, guide: boolean, db: number, signal?: AbortSignal, semitones = 0) => request('GET /songs/{song_id}/preview/peak', { song_id: id }, {
    query: { guide, guide_db: guide ? db : undefined, semitones: semitones || undefined }, signal
  }),
  playbackKeys: (id: string, signal?: AbortSignal) => request('GET /songs/{song_id}/playback/keys', { song_id: id }, { signal }),
  previewKey: async (id: string, body: PreviewKeyRequest, signal?: AbortSignal) => playbackData(await responseFor(`/songs/${encodeURIComponent(id)}/preview/key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }), true)
})

const previewApi = ({ request, mediaUrl }: Transport) => ({
  previewSubtitles: (id: string, body: { resolution: ExportSettings['resolution']; box: boolean; box_opacity: number; draft: TimingUpdate[]; ruby?: boolean | null; title_card?: ExportSettings['title_card']; countdown?: ExportSettings['countdown']; square_view?: SquareView; wide_view?: WideView; second_view?: SquareView; third_view?: SmallView; fourth_view?: SmallView; fifth_view?: SmallView; sixth_view?: SmallView; layout?: AnyLayout; lyric_scale?: number; outlines_off?: PortraitDefaults['outlines_off']; box_tone?: BoxTone; background?: VideoBackground; visualizer_style: VisualizerStyle; screen_dots?: boolean; media_slots?: MediaSlot[]; lyrics?: boolean }) => request('POST /songs/{song_id}/preview/subtitles', { song_id: id }, { json: body }),
  startPreviewVideo: (id: string) => request('POST /songs/{song_id}/preview/video', { song_id: id }),
  previewVideoUrl: (id: string) => mediaUrl(`/songs/${encodeURIComponent(id)}/preview/video`),
  previewBackgroundUrl: (id: string) => mediaUrl(`/songs/${encodeURIComponent(id)}/preview/background`),
  slotMediaUrl: (id: string, slot: MediaSlot, filename: string) => mediaUrl(`/songs/${encodeURIComponent(id)}/preview/slots/${slot}?file=${encodeURIComponent(filename)}`),
  getVisualizerScene: (id: string, query: VisualizerSceneQuery, signal?: AbortSignal) => request('GET /songs/{song_id}/visualizer', { song_id: id }, { query: { ...query }, signal }),
  waitVisualizerRequests: (after: number, signal?: AbortSignal) => request('GET /visualizer/requests', {}, { query: { after }, signal }),
  getVisualizerRequest: (id: string) => request('GET /visualizer/requests/{request_id}', { request_id: id }),
  postVisualizerFrames: (id: string, seq: number, body: Uint8Array<ArrayBuffer>, signal?: AbortSignal) => request('POST /visualizer/requests/{request_id}/frames', { request_id: id }, { query: { seq }, bytes: body, signal }),
  failVisualizerRequest: (id: string, message: string) => request('POST /visualizer/requests/{request_id}/fail', { request_id: id }, { json: { message: message.slice(0, 500) } })
})

const tasteApi = ({ request, responseFor }: Transport) => ({
  startTaste: (id: string, modelId: string, start: number) => request('POST /songs/{song_id}/taste', { song_id: id }, { json: { model_id: modelId, start } }),
  listTastes: (id: string) => request('GET /songs/{song_id}/taste', { song_id: id }),
  tasteTrack: async (id: string, tasteId: string, kind: TasteKind, signal?: AbortSignal) => playbackData(await responseFor(`/songs/${encodeURIComponent(id)}/taste/${encodeURIComponent(tasteId)}/audio?kind=${kind}`, { signal })),
  tasteSource: async (id: string, start: number, signal?: AbortSignal) => playbackData(await responseFor(`/songs/${encodeURIComponent(id)}/taste/source?start=${start}`, { signal }))
})

const recordingApi = ({ request, responseFor }: Transport) => ({
  analyzeRecording: (id: string, recording: string, body: { takes: RecordedTake[] }) => request('POST /songs/{song_id}/recordings/{recording_id}/analyze', { song_id: id, recording_id: recording }, { json: body }),
  recordedPitch: (id: string, recording: string, signal?: AbortSignal) => request('GET /songs/{song_id}/recordings/{recording_id}/pitch', { song_id: id, recording_id: recording }, { signal }),
  recordedSound: async (id: string, recording: string, kind: 'backing' | 'voice', range: { frame: number; frames: number }, signal?: AbortSignal) => (await responseFor(`${recordingPath(id, recording)}/sound?kind=${kind}&frame=${range.frame}&frames=${range.frames}`, { signal })).arrayBuffer(),
  exportRecording: (id: string, recording: string, body: { output_dir: string; voice_db: number }) => request('POST /songs/{song_id}/recordings/{recording_id}/export', { song_id: id, recording_id: recording }, { json: body })
})

export function createApi(options: ApiOptions) {
  const transport = createTransport(options)
  return {
    ...engineApi(transport),
    ...projectApi(transport),
    ...songApi(transport),
    ...lyricsApi(transport),
    ...soundApi(transport),
    ...previewApi(transport),
    ...tasteApi(transport),
    ...recordingApi(transport)
  }
}

export type Api = ReturnType<typeof createApi>
