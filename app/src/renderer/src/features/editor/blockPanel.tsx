import { Button } from '@thewrong/ui'
import { MousePointerClick } from '@/components/icons'
import { LockTip } from '@/components/LockTip'
import { TimeInput } from './DraftInputs'
import { formatTime } from './timeFormat'
import { resizeBlockExactly } from './timelineLogic'
import type { InputDrafts } from './useInputDrafts'
import type { SongEdits } from './useSongEdits'
import type { SongWaveform } from './useSongWaveform'

export function blockPanel(edits: SongEdits, inputs: InputDrafts, wave: SongWaveform, { duration, onChoose }: { duration: number; onChoose: (index: number) => void }) {
  const { block, range, blocks, selectedIssues, drafts, nextAttention, pending } = edits
  const timeLock = wave.active || wave.status === 'error' ? null : '파형을 불러오는 동안 시각을 바꿀 수 없습니다.'
  return block && range ? <div className="space-y-3 pt-3 text-sm">
    <strong>{block.index + 1}</strong><p className="break-words">{block.text}</p>
    <LockTip fill reason={timeLock}>
      <TimeInput key={`${block.index}-start`} label="줄 시작(첫 글자)" editKey="block-start" onInputDraft={inputs.markDraft} onInvalid={inputs.markInvalid} value={range[0]} disabled={pending || !wave.active} onCommit={(value) => { const next = resizeBlockExactly(block, value, range[1], duration); if (!next) return false; edits.update(next); return true }} />
      <TimeInput key={`${block.index}-end`} label="줄 끝(마지막 글자)" editKey="block-end" onInputDraft={inputs.markDraft} onInvalid={inputs.markInvalid} value={range[1]} disabled={pending || !wave.active} onCommit={(value) => { const next = resizeBlockExactly(block, range[0], value, duration); if (!next) return false; edits.update(next); return true }} />
    </LockTip>
    {wave.status === 'error' && <p role="status" className="text-slate-600">파형을 불러오지 못해 시각을 바꿀 수 없습니다.</p>}
    <ul className="ui-scrollbar max-h-36 space-y-1 overflow-auto" aria-label="글자별 시각">{block.chars.map((char, index) => <li key={index}>{char.text} · {formatTime(char.start)} ~ {formatTime(char.end)}</li>)}</ul>
    <p>{block.issue && !block.resolved ? block.issue === 'failed' ? '손으로 맞춰야 함' : '확인 권장' : block.modified ? '수정됨' : '자동 타이밍'}{block.index in drafts ? drafts[block.index] === null ? ' · 자동값 복원 예정 · 저장 안 됨' : ' · 저장 안 됨' : ''}</p>
    {selectedIssues.map((problem, index) => <p key={`${problem.code}-${index}`} role={problem.level === 'error' ? 'alert' : 'status'} className={problem.level === 'error' ? 'text-rose-700' : 'text-amber-700'}>{problem.message}</p>)}
    <Button size="small" variant="secondary" appearance="outlined" disabled={pending || (!(block.index in drafts) && !block.modified)} onClick={edits.resetBlock}>이 블록 되돌리기</Button>
    <div className="flex flex-wrap gap-1"><Button size="small" variant="secondary" appearance="outlined" disabled={!blocks.some((row) => row.index === block.index - 1)} onClick={() => onChoose(block.index - 1)}>이전 블록</Button><Button size="small" variant="secondary" appearance="outlined" disabled={!blocks.some((row) => row.index === block.index + 1)} onClick={() => onChoose(block.index + 1)}>다음 블록</Button><Button size="small" variant="secondary" appearance="outlined" disabled={!nextAttention} onClick={() => { if (nextAttention) onChoose(nextAttention.index) }}>다음 맞춰야 할 줄</Button></div>
  </div> : <div className="flex flex-col items-center gap-2 px-4 py-12 text-center text-sm text-slate-500"><MousePointerClick size={32} aria-hidden="true" className="text-slate-300" /><p>블록을 선택하여 편집</p></div>
}
