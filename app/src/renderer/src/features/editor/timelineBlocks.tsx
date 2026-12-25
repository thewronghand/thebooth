import { Tooltip, UnstyledButton } from '@thewrong/ui'
import type { RefObject } from 'react'
import type { TimingBlock } from '@/lib/api'
import { formatTime } from './timeFormat'
import { blockStyle, characterRange, type BlockIssues, type BlockRow } from './timelineLogic'
import type { BlockEdit } from './useBlockEdit'
import type { BlockGroup } from './useBlockGroup'
import type { DetailView } from './useDetailView'

export type BlockButtons = RefObject<Record<number, HTMLButtonElement | null>>
interface Content {
  blocks: TimingBlock[]
  rows: ReadonlyMap<number, BlockRow>
  selected: number | null
  editable: boolean
  issues: BlockIssues
  resetIndices: ReadonlySet<number>
  buttonsRef: BlockButtons
  choose: (index: number, openInspector: boolean) => void
}

export function timelineBlocks({ blocks, rows, selected, editable, issues, resetIndices, buttonsRef, choose }: Content, edit: BlockEdit, { group, grouped, marquee }: BlockGroup, { percent, span }: DetailView) {
  return blocks.map((block) => {
    const range = characterRange(block)!
    const place = rows.get(block.index)!
    const problemLevel = issues.level(block.index)
    const color = problemLevel === 'error' ? 'border-rose-700 bg-rose-200' : problemLevel === 'warning' ? 'border-amber-600 bg-amber-100' : 'border-brand-500 bg-brand-100'
    const restoring = resetIndices.has(block.index)
    const note = `${restoring ? ' · 저장하면 자동값으로 돌아갑니다' : ''}${issues.of(block.index).map((issue) => ` · ${issue.message}`).join('')}`
    return <div key={block.index} data-reset-pending={restoring || undefined} data-problem-level={problemLevel} className={`absolute grid grid-cols-1 grid-rows-1 border ${color} ${restoring ? 'border-dashed opacity-50' : ''} ${block.index === selected ? 'ring-2 ring-brand-800' : grouped(block.index) || marquee.box && group.has(block.index) ? 'ring-2 ring-brand-400' : ''}`} data-grouped={grouped(block.index) || undefined} style={{ left: `${percent(range[0])}%`, width: `${Math.max(0.2, (range[1] - range[0]) / span * 100)}%`, ...blockStyle(block.index, place) }}>
      <Tooltip content={edit.held ? null : <span className="[overflow-wrap:anywhere]">{block.text}{note}</span>} delayMs={500}><UnstyledButton ref={(element) => { buttonsRef.current[block.index] = element }} aria-label={`${block.index + 1}번째 블록 ${block.text} ${formatTime(range[0])}부터 ${formatTime(range[1])}까지${note}`} aria-pressed={block.index === selected || grouped(block.index)} className={`block h-full w-full touch-none cursor-grab overflow-hidden truncate px-3 text-left focus-visible:ring-offset-2 ${place.crowded ? 'text-[10px] leading-none rpg:text-[16px]' : 'text-xs'}`} onClick={(event) => { if (event.detail === 0) choose(block.index, true) }} onPointerDown={(event) => edit.begin(event, block, 'move')} onPointerMove={edit.move} onPointerUp={edit.end} onPointerCancel={edit.cancel} onKeyDown={(event) => { if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return; event.preventDefault(); if (editable) edit.moveBy(block, (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 0.01 : 0.05)) }}>{block.index + 1}. {block.text}{restoring ? ' · 자동값 복원 예정' : ''}</UnstyledButton></Tooltip>
      {(['start', 'end'] as const).map((edge) => <UnstyledButton key={edge} disabled={!editable} aria-label={`${block.index + 1}번째 블록 ${edge === 'start' ? '시작' : '끝'} 늘이기`} className={`absolute inset-y-0 w-2 max-w-[25%] touch-none bg-brand-700/60 focus-visible:ring-offset-2 ${grouped(block.index) ? 'cursor-grab' : 'cursor-ew-resize'} ${edge === 'start' ? 'left-0' : 'right-0'}`} onPointerDown={(event) => edit.begin(event, block, edge)} onPointerMove={edit.move} onPointerUp={edit.end} onPointerCancel={edit.cancel} onKeyDown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); edit.adjustEdge(block, edge, (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 0.01 : 0.05)) } }} />)}
    </div>
  })
}
