export interface Health {
  ok: boolean
  version: string
}

export interface Model {
  id: string
  arch: string
  purpose: string
  description: string
  details: { keeps: string; fits: string; speed: string | null } | null
  license: string
  license_name?: string | null
  license_url?: string | null
  size: number
  installed: boolean
  supported: boolean
}

export type Gender = 'm2f' | 'f2m' | null
export type StageStatus = 'none' | 'ready' | 'stale'
export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
export type JobStage = 'load' | 'clean' | 'mix' | 'separate' | 'pitch' | 'align' | 'render' | 'write' | 'download' | 'export' | 'proxy'
export type PartialOutputs = Record<string, string>

export interface Variant { key: number; gender: Gender }
export type VideoBackground = 'source' | 'image' | 'solid'
export type BoxTone = 'dark' | 'light' | 'auto'
export type ExportFormat = 'mp3' | 'mp4' | 'boothplay'
export interface ExportSettings {
  formats: ExportFormat[]
  variants: Variant[]
  guide: boolean
  guide_level_db: number
  mr_method: 'stems' | 'subtract'
  save_vocals: boolean
  output_dir: string
  output_dir_picked?: boolean
  file_name?: string | null
  resolution: '1280x720' | '1920x1080'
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
}
export interface ExportRequest extends ExportSettings { visualizer_style: VisualizerStyle }
export type SquareView = 'off' | 'graph' | 'trail' | 'radar'
export type WideView = 'off' | 'bars' | 'heat' | 'rhythm'
export type VisualizerStyle = 'smooth' | 'dots' | 'rpg'
export type ScreenSettingsPatch = Partial<Pick<ExportSettings, 'resolution' | 'background' | 'box' | 'box_opacity' | 'box_tone' | 'ruby' | 'title_card' | 'countdown' | 'pitch_bars' | 'square_view' | 'wide_view' | 'guide_level_db' | 'guide'>>
export type ExportDefaults = Omit<Partial<ExportSettings>, 'variants'> & ScreenSettingsPatch & { variants?: Variant[] | null }
export type MrMethod = ExportSettings['mr_method']
export type LayerBox = [number, number, number, number]
export interface LayerTile { x: number; y: number; width: number; height: number; to_x: number; to_y: number }
export interface VisualizerSceneQuery { square_view: SquareView; wide_view: WideView; box_tone?: BoxTone; background?: VideoBackground }
export interface VisualizerScene { notes: VocalNote[]; levels: number[]; level_rate: number; shade: [number, 'dark' | 'light'][]; boxes: { square: LayerBox; wide: LayerBox } }
export interface VisualizerRequests { version: number; requests: { id: string; frames: number }[] }
export interface VisualizerFrameSpec {
  id: string
  notes: VocalNote[]
  levels: number[]
  level_rate: number
  shade: [number, 'dark' | 'light'][]
  boxes: { square: LayerBox; wide: LayerBox }
  square_view: SquareView
  wide_view: WideView
  style: VisualizerStyle
  opacity: number
  factor: number
  layer: { box: LayerBox; width: number; height: number; frame: [number, number]; tiles: LayerTile[] }
  frames: number
  fps: number
  batch: number
}
export interface PreviewKeyRequest { semitones: number; gender: Gender; start: number; duration: number; mr_method: MrMethod; guide: boolean; guide_db: number }
export interface PlaybackData { data: ArrayBuffer; gain: number; reduction?: number }
export interface SongJob { job_id: string; kind: 'make' | 'export' | 'proxy' | 'taste'; status: 'queued' | 'running' }
export type TasteKind = 'mr' | 'vocals' | 'mix'
export interface TasteResult { taste_id: string; model_id: string; start: number; duration: number; mr_method: MrMethod; created_at: string; gains: Record<TasteKind, number>; valid: boolean }
export interface SongSummary {
  id: string
  title: string
  added_at: string | null
  status: { separation: StageStatus; notes: StageStatus; alignment: StageStatus }
  has_lyrics: boolean
  unreadable: boolean
  job: SongJob | null
  alignment_issues?: AlignmentIssues | null
}
export interface Song extends SongSummary {
  artist?: string | null
  has_ruby?: boolean
  note_count?: number
  playback_revision?: string | null
  guide_playback_revision?: string | null
  results?: { separation: Record<string, string | number> | null; notes: Record<string, string | number> | null }
  background: { filename: string; original_name: string } | null
  source: { filename: string; original_name: string; sha256: string; size: number; video?: boolean } | null
  make_settings: { model_id: string; pitch_extractor: 'fcpe' | 'rmvpe'; lyrics_lang: string }
  has_lyrics_extra: boolean
  export_defaults: ExportDefaults | null
  last_job: JobSnapshot | null
  last_proxy_job?: JobSnapshot | null
  preview_video?: 'none' | 'ready' | 'stale' | null
  timing_modified_blocks?: number
  lyrics_block_count?: number
  lyrics_revision?: string | null
  last_alignment_log?: string | null
  last_alignment_result?: 'success' | 'partial' | 'failure' | null
  project_state?: ProjectState
}
export interface ProjectState { id: string | null; path: string | null; dirty: boolean }
export interface AlignmentIssues {
  kind: 'alignment'
  reason: string
  message: string
  suggestions: string[]
  failed_blocks: number[]
  short_blocks?: number[]
  suspects: {
    block: number
    reason?: 'silence' | 'unstable' | 'stretched' | 'quiet'
    trimmed?: number
    voiced?: number
    silence_start?: number
    silence_end?: number
  }[]
  resolved_blocks?: number[]
  log_path: string | null
}
export interface RubyGroup { kanji_start: number; kanji_end: number; start: number; end: number; candidates: number[]; selected: number; uncertain: boolean; reading: number }
export interface LyricsBlock { number: number; original: string; pronunciation: string; translation: string | null; ruby: RubyGroup[]; syllables: number; pronunciation_syllables: number; error: string | null }
export interface ParsedLyrics { blocks: LyricsBlock[]; removed_sections: number; removed_notes: number; format: 'three_line' | 'lines'; ruby: boolean }
export type LyricsFormat = 'auto' | 'three_line' | 'lines'
export interface LyricsEditorState { version?: number; text: string; language: string; ruby: boolean; format: LyricsFormat; blocks: { ruby: number[] }[] }
export interface TimedCharacter { text: string; start: number; end: number }
export interface TimingBlock { index: number; key: string; occurrence: number; text: string; show: number; hide: number; modified: boolean; chars: TimedCharacter[]; output_start?: number; output_end?: number; auto_start?: number; auto_end?: number; issue?: 'failed' | 'suspect' | null; resolved?: boolean; span?: [number, number] | null; allowed_start?: number; allowed_end?: number; save_issue?: string }
export type WaveformKind = 'vocals' | 'mr' | 'original'
export interface Waveform { duration: number; points: number; values: [number, number][] }
export interface WaveformRange extends Waveform { start: number; end: number }
export type VocalNote = [start: number, end: number, midi: number]
export interface SongNotes { notes: VocalNote[]; auto: VocalNote[]; edited: boolean }
export interface TimingUpdate { index: number; span?: [number, number]; chars?: [number, number][] }
export interface TimingProblem { index: number; level: 'error' | 'warning'; code: string; message: string; seconds?: number }
export interface RecordedTake { frame: number; frames: number; position: number; semitones: number }
export interface RecordingAnalysis { start: number; duration: number; speaker: boolean; clean: boolean; backing_gain: number; voice_gain: number }
export interface JobSnapshot {
  id: string
  kind: 'make' | 'export' | 'pull' | 'proxy' | 'taste' | 'recording' | 'recording_export'
  created_at: string
  status: JobStatus
  stage: JobStage | null
  progress: number | null
  message: string | null
  result: unknown
  error: string | null
  detail?: AlignmentIssues | null
  cancel_requested: boolean
  partial: PartialOutputs | null
}

export interface RecentProject { path: string; title: string; artist: string | null; opened_at: string; exists: boolean }
export type LegacySong = Omit<SongSummary, 'job' | 'unreadable'> & { artist: string | null; job: null; unreadable: false }
export interface OpenProjectOptions { relink?: string; on_conflict?: 'keep_workspace' | 'use_file' }
export interface OpenProjectResult { song: Song; recovered: boolean; restored: boolean }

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

const recordingPath = (id: string, recording: string) => `/songs/${encodeURIComponent(id)}/recordings/${encodeURIComponent(recording)}`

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
  async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
    return await (await responseFor(path, options)).json() as T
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
  health: () => request<Health>('/health'),
  listModels: () => request<Model[]>('/models'),
  pullModel: (id: string, options: { force?: boolean } = {}) => request<{ job_id: string }>(`/models/${encodeURIComponent(id)}/pull${options.force ? '?force=true' : ''}`, { method: 'POST' }),
  deleteModel: (id: string) => request<{ deleted: number }>(`/models/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listJobs: () => request<JobSnapshot[]>('/jobs'),
  getJob: (id: string) => request<JobSnapshot>(`/jobs/${encodeURIComponent(id)}`),
  cancelJob: (id: string) => request<{ ok: boolean }>(`/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
  eventsUrl: (id: string) => mediaUrl(`/jobs/${encodeURIComponent(id)}/events`),
  getFonts: () => request<{ default_font: string; fonts: { key: string; family: string; style?: VisualizerStyle }[] }>('/fonts'),
  getFont: async (key: string) => new Uint8Array(await (await responseFor(`/fonts/${encodeURIComponent(key)}`)).arrayBuffer())
})

const projectApi = ({ request }: Transport) => ({
  addSong: (sourcePath: string, title?: string) => request<Song>('/songs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source_path: sourcePath, title })
  }),
  createProject: () => request<Song>('/songs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({})
  }),
  setSource: (id: string, path: string) => request<Song>(`/songs/${encodeURIComponent(id)}/source`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path })
  }),
  openProject: (path: string, options: OpenProjectOptions = {}) => request<OpenProjectResult>('/projects/open', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, ...options })
  }),
  saveProject: (songId: string, path: string) => request<Song>('/projects/save', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ song_id: songId, path })
  }),
  recentProjects: () => request<RecentProject[]>('/projects/recent'),
  removeRecentProject: (path: string) => request<RecentProject[]>('/projects/recent/remove', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path })
  }),
  legacySongs: () => request<LegacySong[]>('/projects/legacy'),
  migrateSong: (songId: string, directory: string) => request<{ path: string }>('/projects/migrate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ song_id: songId, directory })
  }),
  probeFolder: (directory: string) => request<{ ok: true; executable: string }>('/fs/probe', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ directory })
  })
})

const songApi = ({ request }: Transport) => ({
  getSong: (id: string) => request<Song>(`/songs/${encodeURIComponent(id)}`),
  updateSong: (id: string, body: { title?: string; artist?: string | null; make_settings?: Partial<Song['make_settings']>; export_defaults?: ScreenSettingsPatch; mixer_key?: Variant }) => request<Song>(`/songs/${encodeURIComponent(id)}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }),
  deleteSong: (id: string) => request<{ deleted_path: string }>(`/songs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  setBackground: (id: string, imagePath: string) => request<Song>(`/songs/${encodeURIComponent(id)}/background`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image_path: imagePath })
  }),
  deleteBackground: (id: string) => request<Song>(`/songs/${encodeURIComponent(id)}/background`, { method: 'DELETE' }),
  makeSong: (id: string) => request<{ job_id: string }>(`/songs/${encodeURIComponent(id)}/make`, { method: 'POST' }),
  exportSong: (id: string, body: ExportRequest) => request<{ job_id: string }>(`/songs/${encodeURIComponent(id)}/export`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  })
})

const lyricsApi = ({ request }: Transport) => ({
  parseLyrics: (text: string, language: string, ruby = false, format: LyricsFormat = 'auto') => request<ParsedLyrics>('/lyrics/parse', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, language, ruby, format })
  }),
  readLyricsFile: (path: string) => request<{ text: string }>('/lyrics/read', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path })
  }),
  getLyricsEditor: (id: string) => request<LyricsEditorState>(`/songs/${encodeURIComponent(id)}/lyrics/editor`),
  saveLyricsEditor: (id: string, body: LyricsEditorState) => request<Song>(`/songs/${encodeURIComponent(id)}/lyrics/editor`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }),
  getEditorTiming: (id: string) => request<{ blocks: TimingBlock[] }>(`/songs/${encodeURIComponent(id)}/timing`),
  saveTimingBlocks: (id: string, blocks: TimingUpdate[]) => request<{ blocks: TimingBlock[]; problems: TimingProblem[] }>(`/songs/${encodeURIComponent(id)}/timing`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blocks })
  })
})

const soundApi = ({ request, responseFor, mediaUrl }: Transport) => ({
  getWaveform: (id: string, points = 1200, kind: WaveformKind = 'vocals') => request<Waveform>(`/songs/${encodeURIComponent(id)}/waveform?points=${points}${kind === 'vocals' ? '' : `&kind=${kind}`}`),
  getWaveformRange: (id: string, start: number, end: number, points: number) => request<WaveformRange>(`/songs/${encodeURIComponent(id)}/waveform?start=${start}&end=${end}&points=${points}`),
  getNotes: (id: string, signal?: AbortSignal) => request<SongNotes>(`/songs/${encodeURIComponent(id)}/notes`, { signal }),
  saveNotes: (id: string, notes: VocalNote[] | null) => request<SongNotes>(`/songs/${encodeURIComponent(id)}/notes`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notes })
  }),
  audioUrl: (id: string, kind: 'mix' | 'vocals') => mediaUrl(`/songs/${encodeURIComponent(id)}/audio?kind=${kind}`),
  mixerTrack: async (id: string, kind: 'mr' | 'vocals' | 'guide' | 'original', method: MrMethod, signal?: AbortSignal, semitones = 0) => playbackData(await responseFor(`/songs/${encodeURIComponent(id)}/audio?kind=${kind}&mr_method=${method}&scaled=true${semitones ? `&semitones=${semitones}` : ''}`, { signal })),
  previewPeak: (id: string, method: MrMethod, guide: boolean, db: number, signal?: AbortSignal, semitones = 0) => request<{ reduction_db: number }>(`/songs/${encodeURIComponent(id)}/preview/peak?mr_method=${method}&guide=${guide}${guide ? `&guide_db=${db}` : ''}${semitones ? `&semitones=${semitones}` : ''}`, { signal }),
  playbackKeys: (id: string, method: MrMethod, signal?: AbortSignal) => request<{ semitones: number[] }>(`/songs/${encodeURIComponent(id)}/playback/keys?mr_method=${method}`, { signal }),
  previewKey: async (id: string, body: PreviewKeyRequest, signal?: AbortSignal) => playbackData(await responseFor(`/songs/${encodeURIComponent(id)}/preview/key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }), true)
})

const previewApi = ({ request, mediaUrl }: Transport) => ({
  previewSubtitles: (id: string, body: { resolution: ExportSettings['resolution']; box: boolean; box_opacity: number; draft: TimingUpdate[]; ruby?: boolean | null; title_card?: ExportSettings['title_card']; countdown?: ExportSettings['countdown']; square_view?: SquareView; wide_view?: WideView; box_tone?: BoxTone; background?: VideoBackground; visualizer_style: VisualizerStyle }) => request<{ ass: string; overflow: number }>(`/songs/${encodeURIComponent(id)}/preview/subtitles`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }),
  startPreviewVideo: (id: string) => request<{ ready: true } | { job_id: string }>(`/songs/${encodeURIComponent(id)}/preview/video`, { method: 'POST' }),
  previewVideoUrl: (id: string) => mediaUrl(`/songs/${encodeURIComponent(id)}/preview/video`),
  previewBackgroundUrl: (id: string) => mediaUrl(`/songs/${encodeURIComponent(id)}/preview/background`),
  getVisualizerScene: (id: string, query: VisualizerSceneQuery, signal?: AbortSignal) => {
    const params = new URLSearchParams({ square_view: query.square_view, wide_view: query.wide_view })
    if (query.box_tone) params.set('box_tone', query.box_tone)
    if (query.background) params.set('background', query.background)
    return request<VisualizerScene>(`/songs/${encodeURIComponent(id)}/visualizer?${params.toString()}`, { signal })
  },
  waitVisualizerRequests: (after: number, signal?: AbortSignal) => request<VisualizerRequests>(`/visualizer/requests?after=${after}`, { signal }),
  getVisualizerRequest: (id: string) => request<VisualizerFrameSpec>(`/visualizer/requests/${encodeURIComponent(id)}`),
  postVisualizerFrames: (id: string, seq: number, body: Uint8Array<ArrayBuffer>, signal?: AbortSignal) => request<{ ok: true }>(`/visualizer/requests/${encodeURIComponent(id)}/frames?seq=${seq}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body, signal
  }),
  failVisualizerRequest: (id: string, message: string) => request<{ ok: true }>(`/visualizer/requests/${encodeURIComponent(id)}/fail`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: message.slice(0, 500) })
  })
})

const tasteApi = ({ request, responseFor }: Transport) => ({
  startTaste: (id: string, modelId: string, start: number) => request<{ taste_id: string; job_id: string | null }>(`/songs/${encodeURIComponent(id)}/taste`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model_id: modelId, start })
  }),
  listTastes: (id: string) => request<{ items: TasteResult[]; mr_method: MrMethod }>(`/songs/${encodeURIComponent(id)}/taste`),
  tasteTrack: async (id: string, tasteId: string, kind: TasteKind, signal?: AbortSignal) => playbackData(await responseFor(`/songs/${encodeURIComponent(id)}/taste/${encodeURIComponent(tasteId)}/audio?kind=${kind}`, { signal })),
  tasteSource: async (id: string, start: number, signal?: AbortSignal) => playbackData(await responseFor(`/songs/${encodeURIComponent(id)}/taste/source?start=${start}`, { signal }))
})

const recordingApi = ({ request, responseFor }: Transport) => ({
  analyzeRecording: (id: string, recording: string, body: { takes: RecordedTake[]; mr_method: MrMethod }) => request<{ job_id: string }>(`${recordingPath(id, recording)}/analyze`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }),
  recordedPitch: (id: string, recording: string, signal?: AbortSignal) => request<{ hop: number; f0: number[] }>(`${recordingPath(id, recording)}/pitch`, { signal }),
  recordedSound: async (id: string, recording: string, kind: 'backing' | 'voice', range: { frame: number; frames: number }, signal?: AbortSignal) => (await responseFor(`${recordingPath(id, recording)}/sound?kind=${kind}&frame=${range.frame}&frames=${range.frames}`, { signal })).arrayBuffer(),
  exportRecording: (id: string, recording: string, body: { output_dir: string; voice_db: number }) => request<{ job_id: string }>(`${recordingPath(id, recording)}/export`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  })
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
