import type { AlignmentIssues, ExportDefaults, ExportSettings, JobSnapshot, Model, Song, SongSource, TimingBlock } from '@/lib/api'

export function snapshot(changes: Partial<JobSnapshot> = {}): JobSnapshot {
  return {
    id: 'job-1', kind: 'make', created_at: '2026-01-01T00:00:00Z', status: 'queued',
    stage: null, progress: null, message: null, result: null, error: null, detail: null,
    cancel_requested: false, partial: null, ...changes
  }
}

export function songSource(changes: Partial<SongSource> = {}): SongSource {
  return { filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1, video: false, ...changes }
}

export function exportDefaults(changes: Partial<ExportDefaults> = {}): ExportDefaults {
  return {
    resolution: '1280x720', background: null, box: null, box_opacity: 60, ruby: null, title_card: null, countdown: null,
    guide: false, guide_level_db: -6, variants: null, ...changes
  }
}

export function exportedDefaults(changes: Partial<ExportSettings & ExportDefaults> = {}): ExportSettings & ExportDefaults {
  return { ...exportDefaults(), formats: ['mp4'], variants: [{ key: 0, gender: null }], tracks: ['mr'], mr_method: 'stems', save_vocals: false, output_dir: '/tmp', ...changes }
}

export function alignmentIssues(changes: Partial<AlignmentIssues> = {}): AlignmentIssues {
  return { kind: 'alignment', reason: 'partial', message: '', suggestions: [], failed_blocks: [], short_blocks: [], suspects: [], log_path: null, ...changes }
}

export function songOf(changes: Partial<Song> = {}): Song {
  return {
    id: 'song', title: '곡', artist: null, added_at: '2026-01-01T00:00:00Z', unreadable: false, job: null,
    status: { separation: 'none', notes: 'none', alignment: 'none' }, results: { separation: null, notes: null }, sound_only: false,
    has_lyrics: false, has_lyrics_extra: false, has_ruby: false, lyrics_block_count: 0, lyrics_revision: null, timing_modified_blocks: 0,
    alignment_issues: null, last_alignment_log: null, last_alignment_result: null,
    background: null, slot_media: {}, landscape_media: {}, source: songSource(), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' },
    export_defaults: null, preview_video: null, note_count: 2, playback_revision: 'stems', guide_playback_revision: 'guide',
    last_job: null, last_proxy_job: null, project_state: { id: null, path: null, dirty: false }, ...changes
  }
}

export function modelOf(changes: Partial<Model> = {}): Model {
  return {
    id: 'htdemucs', arch: 'htdemucs', purpose: 'separation', description: '', details: null, license: 'mit', license_name: null, license_url: null,
    size: 1, installed: true, supported: true, ...changes
  }
}

export function timingBlock(changes: Partial<TimingBlock> = {}): TimingBlock {
  const chars = changes.chars ?? []
  const start = chars[0]?.start ?? changes.show ?? 0
  const end = chars.at(-1)?.end ?? changes.hide ?? 0
  return {
    index: 0, key: 'k', occurrence: 0, text: '', show: start, hide: end, modified: false, chars, output_start: start, output_end: end, auto_start: start, auto_end: end,
    issue: null, resolved: false, span: null, allowed_start: 0, allowed_end: end, ...changes
  }
}

export function screenText(html: string): string {
  return html.replace(/<(\w+)\b[^>]*\shidden=""[^>]*>.*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ')
}

export function tipOf(html: string, opening: RegExp): string | null {
  const id = html.match(opening)?.[0].match(/aria-describedby="([^"]+)"/)?.[1]
  return id ? html.match(new RegExp(`<span id="${id}" hidden="">([^<]*)</span>`))?.[1] ?? null : null
}
