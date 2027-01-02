import { PanelBoundary } from '@/features/errors/PanelBoundary'
import { isMaking } from '@/features/songs/songLogic'
import type { VocalNote } from '@/lib/api'
import type { EditorProps } from './editorProps'
import { laneMutes } from './LaneHeads'
import { PanelSeparator } from './PanelSeparator'
import { shownNotes } from './pitchLogic'
import { Timeline, TimelinePlaceholder, type EmptyTimeline } from './Timeline'
import type { EditorLayout } from './useEditorLayout'
import type { useMixer } from './useMixer'
import type { SongEdits } from './useSongEdits'
import type { SongWaveform } from './useSongWaveform'

const NO_NOTES: VocalNote[] = []
interface Moment {
  mixer: ReturnType<typeof useMixer>['mixer']
  position: number
  playing: boolean
  repeating: boolean
  reveal: number
  shown: boolean
  onChoose: (index: number, openInspector: boolean) => void
  onAddLyrics: () => void
  onShowLyrics: () => void
}

export function timelinePanel({ api, song, busy }: Pick<EditorProps, 'api' | 'song' | 'busy'>, layout: EditorLayout, wave: SongWaveform, edits: SongEdits, { mixer, position, playing, repeating, reveal, shown, onChoose, onAddLyrics, onShowLyrics }: Moment) {
  const emptyState: EmptyTimeline = !song.has_lyrics ? 'no-lyrics' : song.status.alignment !== 'ready' ? 'needs-alignment' : edits.timingStatus === 'ready' ? 'empty' : edits.timingStatus
  const notesLock = song.status.notes !== 'ready' ? '만들기를 마치면 음정을 고칠 수 있습니다.' : edits.songNotes.error ?? (edits.songNotes.value ? null : '음표를 불러오는 중입니다.')
  const pitch = {
    notes: edits.songNotes.value ? shownNotes(edits.edits.notes, edits.songNotes.value) : NO_NOTES,
    edited: edits.edits.notes === undefined ? edits.songNotes.value?.edited ?? false : edits.edits.notes !== null,
    editable: !edits.pending && !busy,
    shown,
    lock: notesLock,
    error: song.status.notes === 'ready' ? edits.songNotes.error : null,
    semitones: mixer.playKey,
    onChange: edits.changeNotes,
    onHold: edits.holdPitch,
    onReport: edits.report
  }
  return <div ref={layout.timelineRef} className={`relative flex min-h-0 flex-col ${layout.monitorFits ? 'shrink-0' : 'ui-scrollbar flex-1 overflow-x-hidden overflow-y-auto'}`}>
    {layout.monitorFits && wave.active && <PanelSeparator orientation="horizontal" label="타임라인 높이 조절" value={layout.timeline.shown} min={layout.timeline.min} max={layout.timeline.max} className="inset-x-0 -top-1" onPreview={layout.timeline.preview} onCommit={layout.timeline.commit} onReset={layout.timeline.reset} />}
    <PanelBoundary message="타임라인을 표시하지 못했습니다.">{wave.active ? <Timeline key={wave.active.duration} api={api} songId={song.id} waveform={wave.active} mutes={laneMutes(mixer)} blocks={edits.blocks} selected={edits.selected} selectionVersion={edits.selectionVersion} editable={!edits.pending} busy={busy} emptyState={emptyState} resetIndices={edits.resetIndices} drafts={edits.drafts} compact={layout.shortHeight ? 'short' : 'normal'} fill={!layout.monitorFits} problems={edits.problems} pitch={pitch} position={position} playing={playing && !repeating} detailHeight={layout.timeline.height} reveal={reveal} snap={layout.snap} stopped={!playing} onSnapChange={layout.setSnap} onSelect={onChoose} onChange={edits.update} onSeek={(time) => mixer.seek(time)} onAddLyrics={onAddLyrics} onShowLyrics={onShowLyrics} /> : <TimelinePlaceholder mutes={laneMutes(mixer)} compact={layout.shortHeight ? 'short' : 'normal'} fill={!layout.monitorFits} detailHeight={layout.timeline.height} wave={song.status.separation !== 'ready' ? isMaking(song) ? 'loading' : 'idle' : wave.status === 'error' ? 'error' : 'loading'} />}</PanelBoundary>
  </div>
}
