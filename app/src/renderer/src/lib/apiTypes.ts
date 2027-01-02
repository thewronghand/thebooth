export interface AlignmentIssues {
  kind: 'alignment'
  reason: string
  message: string
  suggestions: string[]
  failed_blocks: number[]
  short_blocks: number[]
  suspects: Suspect[]
  resolved_blocks?: number[]
  log_path: string | null
}
export type AnyLayout = 'tall' | 'sheet' | 'collage' | 'strip' | 'gauge' | 'scene' | 'panel' | 'cinema' | 'poster' | 'duo' | 'twin' | 'pillar'
export interface BackdropPaint { veil: number[]; ink?: string[]; strike?: string[] }
export interface Countdown { min_gap: number }
export interface DeletedModel { deleted: number }
export interface DeletedSong { deleted_path: string }
export interface ExportDefaults {
  resolution: '1280x720' | '1920x1080'
  background: 'source' | 'image' | 'solid' | null
  box: boolean | null
  box_opacity: number
  ruby: boolean | null
  title_card: TitleCard | null
  countdown: Countdown | null
  guide: boolean
  guide_level_db: number
  variants: Variant[] | null
  pitch_bars?: boolean
  square_view?: SquareView
  wide_view?: 'off' | 'bars' | 'heat' | 'rhythm'
  box_tone?: 'dark' | 'light' | 'auto'
  layout?: 'tall' | 'sheet' | 'collage' | 'strip' | 'gauge' | 'scene'
  second_view?: SquareView
  third_view?: SmallView
  fourth_view?: SmallView
  fifth_view?: SmallView
  square_source?: 'vocals' | 'mr' | 'both'
  second_source?: 'vocals' | 'mr' | 'both'
  third_source?: 'vocals' | 'mr' | 'both'
  fourth_source?: 'vocals' | 'mr' | 'both'
  fifth_source?: 'vocals' | 'mr' | 'both'
  lyric_scale?: number
  outlines_off?: ('background' | 'lyrics' | 'wide' | 'square' | 'second' | 'third' | 'fourth' | 'fifth')[]
  screen_theme?: 'default' | 'terminal' | 'rpg' | 'synth' | 'dither' | 'akira' | 'jelly' | 'riso'
  screen_dots?: boolean
  tracker_colors?: TrackerColors
  portrait?: PortraitDefaults
  formats?: ExportFormat[]
  mr_method?: MrMethod
  save_vocals?: boolean
  tracks?: ('mr' | 'vocals')[]
  output_dir?: string
  output_dir_picked?: boolean
  file_name?: string
  lyrics?: boolean | null
}
export interface ExportEstimate { seconds: number }
export type ExportFormat = 'mp3' | 'mp4' | 'boothplay'
export interface ExportResult { variants: ExportedVariant[] }
export interface ExportedVariant { key?: number; gender?: Gender; label: string; paths: Record<string, string> }
export interface FlattenedNotes { notes: VocalNote[]; picked: number[] }
export interface FolderProbe { ok: true; executable: string }
export interface Font { key: string; family: string; style?: 'smooth' | 'dots' | 'rpg' | 'synth' | 'dither' | 'akira' | 'jelly' | 'riso' }
export interface Fonts { default_font: string; fonts: Font[] }
export type Gender = 'm2f' | 'f2m' | null
export type GpuCause = 'unsupported' | 'memory' | 'other'
export interface GpuFailure { kind: 'gpu'; cause: GpuCause; code: number | null; name: string | null; memory_bytes: number | null; driver: string | null; restart: boolean }
export interface Health { ok: boolean; version: string }
export type JobResult = MakeResult | ExportResult | PreviewVideoResult | TasteJobResult | RecordingAnalysis | RecordingFile | string
export interface JobSnapshot {
  id: string
  kind: 'make' | 'prepare' | 'export' | 'pull' | 'proxy' | 'taste' | 'recording' | 'recording_export'
  created_at: string
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
  stage: JobStage | null
  progress: number | null
  message: string | null
  result: JobResult | null
  error: string | null
  detail: AlignmentIssues | GpuFailure | null
  cancel_requested: boolean
  partial: Record<string, string> | null
}
export type JobStage = 'load' | 'clean' | 'mix' | 'separate' | 'pitch' | 'align' | 'render' | 'write' | 'download' | 'export' | 'proxy'
export interface JobStarted { job_id: string }
export type LayerBox = [number, number, number, number]
export interface LayerTile { x: number; y: number; width: number; height: number; to_x: number; to_y: number }
export type LyricWord = [number, number, string, number]
export interface LyricsBlock {
  number: number
  original: string
  pronunciation: string
  translation: string | null
  ruby: RubyGroup[]
  syllables: number
  pronunciation_syllables: number
  error: string | null
}
export interface LyricsEditorBlock { ruby: number[] }
export interface LyricsEditorState { version?: number; text: string; language: string; ruby: boolean; format: 'auto' | 'three_line' | 'lines'; blocks: LyricsEditorBlock[] }
export interface LyricsText { text: string }
export interface MakeResult { song_id: string; cache_hit: Record<string, boolean>; status: SongStatus; warning?: string }
export interface MakeSettings { model_id: string; pitch_extractor: 'fcpe' | 'rmvpe'; lyrics_lang: string }
export type MediaKind = 'image' | 'video'
export type MediaSlot = 'square' | 'wide' | 'second' | 'third' | 'fourth' | 'fifth' | 'sixth' | 'closeup'
export interface Model {
  id: string
  arch: string
  purpose: string
  description: string
  details: ModelDetails | null
  license: string
  license_name: string | null
  license_url: string | null
  size: number
  installed: boolean
  supported: boolean
}
export interface ModelDetails { keeps: string; fits: string; speed: string | null }
export type MrMethod = 'stems' | 'subtract'
export interface Ok { ok: true }
export interface OpenProjectResult { song: Song; recovered: boolean; restored: boolean }
export interface ParsedLyrics { blocks: LyricsBlock[]; removed_sections: number; removed_notes: number; format: 'three_line' | 'lines'; ruby: boolean }
export interface PendingVisualizerRequest { id: string; frames: number }
export interface PictureCloseup { box: LayerBox; zoom: number; focus: [number, number] }
export interface PlaybackKeys { semitones: number[] }
export interface PortraitDefaults {
  layout?: 'panel' | 'cinema' | 'poster' | 'duo' | 'twin' | 'pillar'
  square_view?: SquareView
  wide_view?: 'off' | 'bars' | 'heat' | 'rhythm'
  second_view?: SquareView
  third_view?: SmallView
  fourth_view?: SmallView
  fifth_view?: SmallView
  sixth_view?: SmallView
  square_source?: 'vocals' | 'mr' | 'both'
  second_source?: 'vocals' | 'mr' | 'both'
  third_source?: 'vocals' | 'mr' | 'both'
  fourth_source?: 'vocals' | 'mr' | 'both'
  fifth_source?: 'vocals' | 'mr' | 'both'
  sixth_source?: 'vocals' | 'mr' | 'both'
  lyric_scale?: number
  outlines_off?: ('background' | 'lyrics' | 'wide' | 'square' | 'second' | 'third' | 'fourth' | 'fifth' | 'sixth')[]
  box_tone?: 'dark' | 'light'
  tracker_colors?: TrackerColors
}
export interface PreviewAreas { lyrics: LayerBox; pictures: LayerBox[]; slots: VisualizerBoxes }
export interface PreviewPeak { reduction_db: number }
export interface PreviewSubtitles { ass: string; overflow: number; areas: PreviewAreas; layout?: SceneLayout; frame?: VideoFrame; words?: LyricWord[] }
export interface PreviewVideoReady { ready: true }
export interface PreviewVideoResult { song_id: string; ready: true }
export interface ProjectPath { path: string }
export interface ProjectState { id: string | null; path: string | null; dirty: boolean }
export interface RecentProject { path: string; title: string; artist: string | null; opened_at: string; exists: boolean }
export interface RecordedPitch { hop: number; f0: number[] }
export interface RecordingAnalysis { start: number; duration: number; speaker: boolean; clean: boolean; backing_gain: number; voice_gain: number }
export interface RecordingFile { path: string }
export interface RubyGroup { kanji_start: number; kanji_end: number; start: number; end: number; candidates: number[]; selected: number; uncertain: boolean; reading: number }
export interface SavedTiming { blocks: TimingBlock[]; problems: TimingProblem[] }
export interface SceneLayout {
  name: AnyLayout
  picture?: LayerBox
  canvas: StyleColors
  panels_stay: boolean
  closeup?: PictureCloseup
  media?: Partial<Record<MediaSlot, LayerBox>>
  ruled?: boolean
  gray_contrast?: number
}
export interface SlotBackdrop { rate: number; dark: BackdropPaint; light: BackdropPaint }
export interface SlotMedia { filename: string; original_name: string; kind: MediaKind }
export type SmallView = 'off' | 'ring' | 'spectrum' | 'ridge' | 'wave' | 'curtain' | 'kurage' | 'drift' | 'string' | 'ridge_print' | 'spectrum_ink' | 'vector' | 'glide' | 'polygraph' | 'radiant' | 'tracker' | 'plexus' | 'trace' | 'score' | 'flow' | 'starwords' | 'berries' | 'roots' | 'form' | 'constellation' | 'scatter' | 'tumbler' | 'halftone' | 'census' | 'isobar' | 'tally' | 'field_note' | 'thread' | 'unravel' | 'listening_score' | 'arcs' | 'ledger' | 'monotype' | 'keys'
export interface Song extends SongSummary {
  note_count: number
  playback_revision: string | null
  guide_playback_revision: string | null
  last_job: JobSnapshot | null
  last_proxy_job: JobSnapshot | null
  project_state: ProjectState
}
export interface SongBackground { filename: string; original_name: string }
export interface SongJob { job_id: string; kind: 'make' | 'prepare' | 'export' | 'proxy'; status: 'queued' | 'running' }
export interface SongNotes { notes: VocalNote[]; auto: VocalNote[]; edited: boolean }
export interface SongResults { separation: Record<string, string | number> | null; notes: Record<string, string | number> | null }
export interface SongSource { filename: string; original_name: string; sha256: string; size: number; video: boolean }
export interface SongStatus { separation: StageStatus; notes: StageStatus; alignment: StageStatus }
export interface SongSummary {
  id: string
  title: string
  artist: string | null
  added_at: string
  status: SongStatus
  has_lyrics: boolean
  has_lyrics_extra: boolean
  has_ruby: boolean
  unreadable: false
  job: SongJob | null
  alignment_issues: AlignmentIssues | null
  results: SongResults
  sound_only: boolean
  background: SongBackground | null
  slot_media: Partial<Record<MediaSlot, SlotMedia>>
  landscape_media: Partial<Record<MediaSlot, SlotMedia>>
  source: SongSource | null
  make_settings: MakeSettings
  export_defaults: ExportDefaults | null
  preview_video: 'none' | 'ready' | 'stale' | null
  timing_modified_blocks: number
  lyrics_block_count: number
  lyrics_revision: string | null
  last_alignment_log: string | null
  last_alignment_result: 'success' | 'partial' | 'failure' | null
}
export interface SoundBands { rate: number; count: number; data: string }
export interface SoundBeats { at: number[]; first_bar: number }
export type SoundHit = [number, number, number]
export interface SoundStereo { rate: number; left: string; right: string }
export type SoundTone = [number, number, number]
export interface SoundWave { rate: number; data: string }
export interface SourceSound { bands?: SoundBands; wave?: SoundWave; levels?: SoundBands; pan?: SoundBands; stereo?: SoundStereo; hits?: SoundHit[]; tones?: SoundTone[] }
export interface SplitSlots {
  second_view?: SquareView
  third_view?: SmallView
  fourth_view?: SmallView
  fifth_view?: SmallView
  sixth_view?: SmallView
  sixth_source?: 'vocals' | 'mr' | 'both'
}
export type SquareView = 'off' | 'graph' | 'trail' | 'radar' | 'ring' | 'spectrum' | 'ridge' | 'wave' | 'curtain' | 'kurage' | 'drift' | 'string' | 'ridge_print' | 'spectrum_ink' | 'vector' | 'glide' | 'polygraph' | 'radiant' | 'tracker' | 'plexus' | 'trace' | 'score' | 'flow' | 'starwords' | 'berries' | 'roots' | 'form' | 'constellation' | 'scatter' | 'tumbler' | 'halftone' | 'census' | 'isobar' | 'tally' | 'field_note' | 'thread' | 'unravel' | 'listening_score' | 'arcs' | 'ledger' | 'monotype' | 'keys'
export type StageStatus = 'none' | 'ready' | 'stale'
export interface StyleColors { smooth: string; dots: string; rpg: string; synth: string; dither: string; akira: string; jelly: string; riso: string }
export interface Suspect {
  block: number
  reason: 'silence' | 'unstable' | 'stretched' | 'quiet'
  trimmed?: number
  voiced?: number
  silence_start?: number
  silence_end?: number
}
export interface TasteGains { mr: number; vocals: number; mix: number }
export interface TasteJobResult extends TasteResult { song_id: string }
export interface TasteResult { taste_id: string; model_id: string; start: number; duration: number; mr_method: MrMethod; created_at: string; gains: TasteGains; valid: boolean }
export interface TasteStarted { taste_id: string; job_id: string | null }
export interface Tastes { items: TasteResult[]; mr_method: MrMethod }
export interface TimedCharacter { text: string; start: number; end: number }
export interface Timing { blocks: TimingBlock[] }
export interface TimingBlock {
  index: number
  key: string
  occurrence: number
  text: string
  show: number
  hide: number
  modified: boolean
  chars: TimedCharacter[]
  output_start: number
  output_end: number
  auto_start: number
  auto_end: number
  issue: 'failed' | 'suspect' | null
  resolved: boolean
  span: [number, number] | null
  save_issue?: string
  allowed_start: number
  allowed_end: number
}
export interface TimingProblem { index: number; level: 'error' | 'warning'; code: string; message: string; seconds?: number }
export interface TitleCard { seconds: number }
export type TrackerColor = 'auto' | 'red' | 'orange' | 'yellow' | 'green' | 'teal' | 'blue' | 'purple' | 'pink'
export type TrackerColors = Partial<Record<TrackerSlot, TrackerColor>>
export type TrackerSlot = 'square' | 'second' | 'third' | 'fourth' | 'fifth' | 'sixth'
export interface UnreadableSong { id: string; title: string; added_at: null; status: SongStatus; has_lyrics: false; unreadable: true; job: null }
export interface Variant { key: number; gender: Gender }
export interface VideoFrame { size: [number, number]; kept: [number, number, number, number]; placed: [number, number, number, number] }
export interface VisualizerBoxes { square: LayerBox; wide: LayerBox; second?: LayerBox; third?: LayerBox; fourth?: LayerBox; fifth?: LayerBox; sixth?: LayerBox }
export interface VisualizerFrameSpec extends VisualizerScene, SplitSlots {
  id: string
  square_source: 'vocals' | 'mr' | 'both'
  second_source: 'vocals' | 'mr' | 'both'
  third_source: 'vocals' | 'mr' | 'both'
  fourth_source: 'vocals' | 'mr' | 'both'
  fifth_source: 'vocals' | 'mr' | 'both'
  square_view: SquareView
  wide_view: 'off' | 'bars' | 'heat' | 'rhythm'
  style: 'smooth' | 'dots' | 'rpg' | 'synth' | 'dither' | 'akira' | 'jelly' | 'riso'
  dots: boolean
  opacity: number
  outlines_off: ('background' | 'lyrics' | 'wide' | 'square' | 'second' | 'third' | 'fourth' | 'fifth' | 'sixth')[]
  factor: number
  layer: VisualizerLayer
  frames: number
  fps: number
  batch: number
  tracker_colors?: TrackerColors
  backdrop_loops?: Partial<Record<TrackerSlot, number>>
}
export interface VisualizerLayer { box: LayerBox; width: number; height: number; frame: [number, number]; tiles: LayerTile[] }
export interface VisualizerRequests { version: number; requests: PendingVisualizerRequest[] }
export interface VisualizerScene {
  notes: VocalNote[]
  levels: number[]
  level_rate: number
  shade: [number, 'dark' | 'light'][]
  boxes: VisualizerBoxes
  layout?: SceneLayout
  sound?: VisualizerSound
  words?: LyricWord[]
  backdrops?: Partial<Record<TrackerSlot, SlotBackdrop>>
}
export interface VisualizerSound { beats?: SoundBeats; vocals?: SourceSound; mr?: SourceSound; both?: SourceSound }
export type VocalNote = [number, number, number]
export interface Waveform { duration: number; points: number; values: [number, number][] }
export interface WaveformRange { duration: number; points: number; values: [number, number][]; start: number; end: number }
export interface Responses {
  'GET /health': Health
  'POST /shutdown': Ok
  'GET /models': Model[]
  'POST /models/{model_id}/pull': JobStarted
  'DELETE /models/{model_id}': DeletedModel
  'GET /fonts': Fonts
  'GET /jobs': JobSnapshot[]
  'GET /jobs/{job_id}': JobSnapshot
  'GET /jobs/{job_id}/events': JobSnapshot
  'POST /jobs/{job_id}/cancel': Ok
  'GET /songs': (SongSummary | UnreadableSong)[]
  'POST /songs': Song
  'GET /songs/{song_id}': Song
  'PATCH /songs/{song_id}': Song
  'DELETE /songs/{song_id}': DeletedSong
  'PUT /songs/{song_id}/source': Song
  'PUT /songs/{song_id}/background': Song
  'DELETE /songs/{song_id}/background': Song
  'PUT /songs/{song_id}/slots/{slot}': Song
  'DELETE /songs/{song_id}/slots/{slot}': Song
  'PUT /songs/{song_id}/lyrics': Song
  'DELETE /songs/{song_id}/lyrics': Song
  'GET /songs/{song_id}/lyrics/editor': LyricsEditorState
  'PUT /songs/{song_id}/lyrics/editor': Song
  'POST /lyrics/parse': ParsedLyrics
  'POST /lyrics/read': LyricsText
  'GET /songs/{song_id}/timing': Timing
  'PUT /songs/{song_id}/timing': SavedTiming
  'POST /projects/save': Song
  'POST /projects/open': OpenProjectResult
  'GET /projects/recent': RecentProject[]
  'POST /projects/recent/remove': RecentProject[]
  'GET /projects/legacy': SongSummary[]
  'POST /projects/migrate': ProjectPath
  'POST /fs/probe': FolderProbe
  'POST /songs/{song_id}/prepare': JobStarted
  'POST /songs/{song_id}/make': JobStarted
  'POST /songs/{song_id}/export': JobStarted
  'POST /songs/{song_id}/export/estimate': ExportEstimate
  'GET /songs/{song_id}/waveform': WaveformRange | Waveform
  'GET /songs/{song_id}/notes': SongNotes
  'PUT /songs/{song_id}/notes': SongNotes
  'POST /songs/{song_id}/notes/flatten': FlattenedNotes
  'GET /songs/{song_id}/preview/peak': PreviewPeak
  'GET /songs/{song_id}/playback/keys': PlaybackKeys
  'POST /songs/{song_id}/preview/subtitles': PreviewSubtitles
  'POST /songs/{song_id}/preview/video': PreviewVideoReady | JobStarted
  'GET /songs/{song_id}/visualizer': VisualizerScene
  'GET /visualizer/requests': VisualizerRequests
  'GET /visualizer/requests/{request_id}': VisualizerFrameSpec
  'POST /visualizer/requests/{request_id}/frames': Ok
  'POST /visualizer/requests/{request_id}/fail': Ok
  'POST /songs/{song_id}/taste': TasteStarted
  'GET /songs/{song_id}/taste': Tastes
  'POST /songs/{song_id}/recordings/{recording_id}/analyze': JobStarted
  'GET /songs/{song_id}/recordings/{recording_id}/pitch': RecordedPitch
  'POST /songs/{song_id}/recordings/{recording_id}/export': JobStarted
}
