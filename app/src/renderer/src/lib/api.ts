export interface Health {
  ok: boolean
  version: string
}

export interface Model {
  id: string
  arch: string
  purpose: string
  description: string
  /** 고를 때 보는 설명: 남기고 빼는 것 / 어울리는 곡 / 상대 속도(재 보지 않았으면 없음) */
  details: { keeps: string; fits: string; speed: string | null } | null
  license: string
  /** 짧은 라이선스 이름(MIT 등). 원 배포처에 표기가 없으면 null(또는 없음). */
  license_name?: string | null
  /** 라이선스 페이지(https). 없으면 null(또는 없음). */
  license_url?: string | null
  size: number
  installed: boolean
  supported: boolean
}

export type Gender = 'm2f' | 'f2m' | null
export type StageStatus = 'none' | 'ready' | 'stale'
export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
export type JobStage = 'load' | 'separate' | 'pitch' | 'align' | 'render' | 'write' | 'download' | 'export' | 'proxy'
export type PartialOutputs = Record<string, string>

export interface Variant { key: number; gender: Gender }
export type VideoBackground = 'source' | 'image' | 'solid'
export interface ExportSettings {
  formats: ('mp3' | 'mp4')[]
  variants: Variant[]
  guide: boolean
  guide_level_db: number
  mr_method: 'stems' | 'subtract'
  save_vocals: boolean
  output_dir: string
  resolution: '1280x720' | '1920x1080'
  background?: VideoBackground | null
  box?: boolean | null
  box_opacity: number
  lyrics?: boolean | null
  ruby?: boolean | null
  title_card?: { seconds: number } | null
  countdown?: { min_gap: number } | null
}
export type ScreenSettingsPatch = Partial<Pick<ExportSettings, 'resolution' | 'background' | 'box' | 'box_opacity' | 'ruby' | 'title_card' | 'countdown' | 'guide_level_db' | 'guide'>>
// 내보내기 전 곡은 믹서에서 키를 정하기 전까지 variants가 null이다
export type ExportDefaults = Omit<Partial<ExportSettings>, 'variants'> & ScreenSettingsPatch & { variants?: Variant[] | null }
export type MrMethod = ExportSettings['mr_method']
export interface PreviewKeyRequest { semitones: number; gender: Gender; start: number; duration: number; mr_method: MrMethod; guide: boolean; peak_guide: boolean; guide_db: number }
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
  /** 새로 만들기로 만든 곡은 음원을 넣기 전까지 null이다. */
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
  /** .booth 프로젝트 파일 상태. 저장한 적 없으면 path null·dirty true. dirty는 작업 공간이 마지막 저장과 다른지다. */
  project_state?: ProjectState
}
export interface ProjectState { id: string | null; path: string | null; dirty: boolean }
export interface AlignmentIssues {
  kind: 'alignment'
  reason: string
  message: string
  suggestions: string[]
  failed_blocks: number[]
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
export interface Waveform { duration: number; points: number; values: [number, number][] }
export interface WaveformRange extends Waveform { start: number; end: number }
export interface TimingUpdate { index: number; span?: [number, number]; chars?: [number, number][] }
export interface TimingProblem { index: number; level: 'error' | 'warning'; code: string; message: string; seconds?: number }
export interface JobSnapshot {
  id: string
  kind: 'make' | 'export' | 'pull' | 'proxy' | 'taste'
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

/** 시작 화면 최근 목록 항목(/projects/recent). opened_at은 마지막으로 열거나 저장한 시각이다. */
export interface RecentProject { path: string; title: string; artist: string | null; opened_at: string; exists: boolean }
/**
 * 프로젝트 파일이 생기기 전 보관함에 만든 곡(/projects/legacy). 읽을 수 없는 곡은 빠지고,
 * 진행 중 작업은 채우지 않아 job은 늘 null이다(작업 중이면 옮기기·삭제 요청이 409로 거절된다).
 */
export type LegacySong = Omit<SongSummary, 'job' | 'unreadable'> & { artist: string | null; job: null; unreadable: false }
export interface OpenProjectOptions { relink?: string; on_conflict?: 'keep_workspace' | 'use_file' }
export interface OpenProjectResult { song: Song; recovered: boolean; restored: boolean }

export class ApiError extends Error {
  /** body: 오류 응답 본문(JSON). /projects/open의 code·song_id·other_source 등을 호출부가 읽는다. */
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

export function createApi({ baseUrl, token }: ApiOptions) {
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
      let body: unknown = null
      try {
        body = await response.json()
        if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') message = body.error
        if (typeof body === 'object' && body !== null && 'problems' in body && Array.isArray(body.problems)) {
          problems = body.problems.filter((item: unknown): item is TimingProblem => typeof item === 'object' && item !== null && 'index' in item && typeof item.index === 'number' && 'level' in item && (item.level === 'error' || item.level === 'warning') && 'code' in item && typeof item.code === 'string' && 'message' in item && typeof item.message === 'string')
        }
      } catch {
        // 형식이 다른 오류 응답은 기본 안내로 표시한다.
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
  async function playbackData(response: Response, preview = false): Promise<PlaybackData> {
    const gain = Number(response.headers.get('X-Thebooth-Gain'))
    if (!Number.isFinite(gain) || gain < 1) throw new Error('재생 음량 정보를 읽을 수 없습니다.')
    const value = response.headers.get('X-Thebooth-Reduction')
    const reduction = value === null ? undefined : Number(value)
    if (preview && (reduction === undefined || !Number.isFinite(reduction) || reduction > 0)) throw new Error('키 미리듣기 음량 정보를 읽을 수 없습니다.')
    return { data: await response.arrayBuffer(), gain, reduction }
  }

  return {
    health: () => request<Health>('/health'),
    listModels: () => request<Model[]>('/models'),
    /** force면 manifest가 아는 기존 파일을 지우고 다시 받는다(재설치). 진행 중 작업이 있으면 409. */
    pullModel: (id: string, options: { force?: boolean } = {}) => request<{ job_id: string }>(`/models/${encodeURIComponent(id)}/pull${options.force ? '?force=true' : ''}`, { method: 'POST' }),
    /** manifest가 아는 그 모델 파일만 지운다. 설치되지 않았으면 404, 진행 중 작업이 있으면 409. */
    deleteModel: (id: string) => request<{ deleted: number }>(`/models/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    listJobs: () => request<JobSnapshot[]>('/jobs'),
    getSong: (id: string) => request<Song>(`/songs/${encodeURIComponent(id)}`),
    getFonts: () => request<{ default_font: string; fonts: { key: string; family: string }[] }>('/fonts'),
    getFont: async (key: string) => new Uint8Array(await (await responseFor(`/fonts/${encodeURIComponent(key)}`)).arrayBuffer()),
    previewSubtitles: (id: string, body: { resolution: ExportSettings['resolution']; box: boolean; box_opacity: number; draft: TimingUpdate[]; ruby?: boolean | null; title_card?: ExportSettings['title_card']; countdown?: ExportSettings['countdown'] }) => request<{ ass: string; overflow: number }>(`/songs/${encodeURIComponent(id)}/preview/subtitles`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }),
    startPreviewVideo: (id: string) => request<{ ready: true } | { job_id: string }>(`/songs/${encodeURIComponent(id)}/preview/video`, { method: 'POST' }),
    previewVideoUrl: (id: string) => mediaUrl(`/songs/${encodeURIComponent(id)}/preview/video`),
    previewBackgroundUrl: (id: string) => mediaUrl(`/songs/${encodeURIComponent(id)}/preview/background`),
    addSong: (sourcePath: string, title?: string) => request<Song>('/songs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source_path: sourcePath, title })
    }),
    /** 음원 없는 새 프로젝트(작업 공간)를 만든다. */
    createProject: () => request<Song>('/songs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({})
    }),
    setSource: (id: string, path: string) => request<Song>(`/songs/${encodeURIComponent(id)}/source`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path })
    }),
    openProject: (path: string, options: OpenProjectOptions = {}) => request<OpenProjectResult>('/projects/open', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, ...options })
    }),
    /** 작업 공간을 .booth로 저장한다. 저장한 경로와 다르면(다른 이름으로 저장) 새 프로젝트가 된다. */
    saveProject: (songId: string, path: string) => request<Song>('/projects/save', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ song_id: songId, path })
    }),
    recentProjects: () => request<RecentProject[]>('/projects/recent'),
    removeRecentProject: (path: string) => request<RecentProject[]>('/projects/recent/remove', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path })
    }),
    legacySongs: () => request<LegacySong[]>('/projects/legacy'),
    /** 이전 보관함 곡을 directory에 .booth로 꺼낸다(원곡 사본을 옆에 두고 최근 목록에 등록). 작업 중이면 409. */
    migrateSong: (songId: string, directory: string) => request<{ path: string }>('/projects/migrate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ song_id: songId, directory })
    }),
    /** 사이드카 프로세스로 폴더에 시험 파일을 쓰고 지운다. 막히면 ApiError(body.code 'write_blocked', body.executable). */
    probeFolder: (directory: string) => request<{ ok: true; executable: string }>('/fs/probe', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ directory })
    }),
    updateSong: (id: string, body: { title?: string; artist?: string | null; make_settings?: Partial<Song['make_settings']>; export_defaults?: ScreenSettingsPatch; mixer_key?: Variant }) => request<Song>(`/songs/${encodeURIComponent(id)}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }),
    parseLyrics: (text: string, language: string, ruby = false, format: LyricsFormat = 'auto') => request<ParsedLyrics>('/lyrics/parse', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, language, ruby, format })
    }),
    getLyricsEditor: (id: string) => request<LyricsEditorState>(`/songs/${encodeURIComponent(id)}/lyrics/editor`),
    saveLyricsEditor: (id: string, body: LyricsEditorState) => request<Song>(`/songs/${encodeURIComponent(id)}/lyrics/editor`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }),
    getEditorTiming: (id: string) => request<{ blocks: TimingBlock[] }>(`/songs/${encodeURIComponent(id)}/timing`),
    saveTimingBlocks: (id: string, blocks: TimingUpdate[]) => request<{ blocks: TimingBlock[]; problems: TimingProblem[] }>(`/songs/${encodeURIComponent(id)}/timing`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blocks })
    }),
    getWaveform: (id: string, points = 1200) => request<Waveform>(`/songs/${encodeURIComponent(id)}/waveform?points=${points}`),
    getWaveformRange: (id: string, start: number, end: number, points: number) => request<WaveformRange>(`/songs/${encodeURIComponent(id)}/waveform?start=${start}&end=${end}&points=${points}`),
    audioUrl(id: string, kind: 'mix' | 'vocals') {
      const url = new URL(`/songs/${encodeURIComponent(id)}/audio`, baseUrl)
      url.searchParams.set('kind', kind)
      url.searchParams.set('token', token)
      return url.toString()
    },
    // semitones: 편집기에서 곡 전체를 바꾼 최종 키(0이면 원키). 사이드카가 키별로 캐시하고 내보내기에서 다시 쓴다.
    mixerTrack: async (id: string, kind: 'mr' | 'vocals' | 'guide', method: MrMethod, signal?: AbortSignal, semitones = 0) => playbackData(await responseFor(`/songs/${encodeURIComponent(id)}/audio?kind=${kind}&mr_method=${method}&scaled=true${semitones ? `&semitones=${semitones}` : ''}`, { signal })),
    previewPeak: (id: string, method: MrMethod, guide: boolean, db: number, signal?: AbortSignal, semitones = 0) => request<{ reduction_db: number }>(`/songs/${encodeURIComponent(id)}/preview/peak?mr_method=${method}&guide=${guide}${guide ? `&guide_db=${db}` : ''}${semitones ? `&semitones=${semitones}` : ''}`, { signal }),
    playbackKeys: (id: string, method: MrMethod, signal?: AbortSignal) => request<{ semitones: number[] }>(`/songs/${encodeURIComponent(id)}/playback/keys?mr_method=${method}`, { signal }),
    previewKey: async (id: string, body: PreviewKeyRequest, signal?: AbortSignal) => playbackData(await responseFor(`/songs/${encodeURIComponent(id)}/preview/key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }), true),
    startTaste: (id: string, modelId: string, start: number) => request<{ taste_id: string; job_id: string | null }>(`/songs/${encodeURIComponent(id)}/taste`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model_id: modelId, start })
    }),
    listTastes: (id: string) => request<{ items: TasteResult[]; mr_method: MrMethod }>(`/songs/${encodeURIComponent(id)}/taste`),
    tasteTrack: async (id: string, tasteId: string, kind: TasteKind, signal?: AbortSignal) => playbackData(await responseFor(`/songs/${encodeURIComponent(id)}/taste/${encodeURIComponent(tasteId)}/audio?kind=${kind}`, { signal })),
    tasteSource: async (id: string, start: number, signal?: AbortSignal) => playbackData(await responseFor(`/songs/${encodeURIComponent(id)}/taste/source?start=${start}`, { signal })),
    setBackground: (id: string, imagePath: string) => request<Song>(`/songs/${encodeURIComponent(id)}/background`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image_path: imagePath })
    }),
    deleteBackground: (id: string) => request<Song>(`/songs/${encodeURIComponent(id)}/background`, { method: 'DELETE' }),
    makeSong: (id: string) => request<{ job_id: string }>(`/songs/${encodeURIComponent(id)}/make`, { method: 'POST' }),
    exportSong: (id: string, body: ExportSettings) => request<{ job_id: string }>(`/songs/${encodeURIComponent(id)}/export`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }),
    deleteSong: (id: string) => request<{ deleted_path: string }>(`/songs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    getJob: (id: string) => request<JobSnapshot>(`/jobs/${encodeURIComponent(id)}`),
    cancelJob: (id: string) => request<{ ok: boolean }>(`/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
    eventsUrl(id: string) {
      const url = new URL(`/jobs/${encodeURIComponent(id)}/events`, baseUrl)
      url.searchParams.set('token', token)
      return url.toString()
    }
  }
}

export type Api = ReturnType<typeof createApi>
