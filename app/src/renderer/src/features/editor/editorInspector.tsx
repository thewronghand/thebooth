import { Button, Tabs } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { PanelBoundary } from '@/features/errors/PanelBoundary'
import { AlignmentNotice } from '@/features/songs/AlignmentNotice'
import { lyricsStatus } from '@/features/songs/songLogic'
import type { TimingBlock } from '@/lib/api'
import type { EditorProps } from './editorProps'
import { ScreenApplying } from './screenPanel'
import type { Inspector } from './useInspector'

const INSPECTOR_TABS_CLASS_NAME = 'inspector-tabs flex min-h-0 flex-1 flex-col [&>[role=tablist]]:shrink-0 [&>[role=tabpanel]]:-mr-4 [&>[role=tabpanel]]:min-h-0 [&>[role=tabpanel]]:flex-1 [&>[role=tabpanel]]:overflow-y-auto [&>[role=tabpanel]]:pb-4'

export function lyricsPanel(props: Pick<EditorProps, 'song' | 'busy' | 'alignmentFailure' | 'onAlignmentHelp'>, { needsAttention, onChoose, onOpenLyrics }: { needsAttention: TimingBlock[]; onChoose: (index: number) => void; onOpenLyrics: () => void }) {
  const { song } = props
  const failedAlignment = song.status.alignment !== 'ready' && song.last_alignment_result === 'failure' ? props.alignmentFailure ?? null : null
  return <div className="space-y-3 pt-3 text-sm"><AlignmentNotice label={lyricsStatus(song)} failure={failedAlignment} logPath={song.alignment_issues?.log_path ?? failedAlignment?.log_path ?? song.last_alignment_log ?? null} onHelp={props.onAlignmentHelp} /><Button size="small" disabled={props.busy || !song.source} onClick={() => onOpenLyrics()}>가사 편집</Button>{needsAttention.length > 0 && <><h3 className="font-semibold">맞춰야 할 줄</h3><ul className="space-y-1">{needsAttention.map((row) => <li key={row.index}><Button type="button" appearance="link" onClick={() => onChoose(row.index)}>{row.index + 1}. {row.text}</Button></li>)}</ul></>}</div>
}

interface Panels { block: () => ReactNode; lyrics: () => ReactNode; screen: () => ReactNode }

export function editorInspector(inspector: Inspector, panels: Panels, { width, applying }: { width: number; applying: boolean }) {
  return <aside ref={inspector.drawerRef} tabIndex={-1} role={inspector.drawerMode ? 'dialog' : undefined} aria-modal={inspector.drawerMode ? true : undefined} aria-label="편집기 설정" className={inspector.drawerMode ? 'fixed inset-y-0 top-(--titlebar-height) right-0 z-30 flex w-[min(360px,90vw)] flex-col overflow-hidden border-l border-slate-200 bg-surface px-4 pt-4 shadow-xl' : 'flex shrink-0 flex-col overflow-hidden border-l border-slate-200 bg-surface px-4 pt-4'} style={inspector.drawerMode ? undefined : { width: width }}>
    {inspector.drawerMode && <Button size="small" variant="secondary" appearance="outlined" onClick={inspector.closeDrawer}>설정 닫기</Button>}
    <Tabs aria-label="인스펙터" className={INSPECTOR_TABS_CLASS_NAME} value={inspector.tab} onValueChange={inspector.setTab} keepMounted items={[{ value: 'block', label: '블록', content: <PanelBoundary message="블록 설정을 표시하지 못했습니다.">{panels.block}</PanelBoundary> }, { value: 'lyrics', label: '가사', content: <PanelBoundary message="가사 설정을 표시하지 못했습니다.">{panels.lyrics}</PanelBoundary> }, { value: 'screen', label: '화면', content: <PanelBoundary message="화면 설정을 표시하지 못했습니다.">{() => <div className="relative min-h-full">{panels.screen()}{applying && <ScreenApplying />}</div>}</PanelBoundary> }]} />
  </aside>
}
