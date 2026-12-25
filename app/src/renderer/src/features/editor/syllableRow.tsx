import { UnstyledButton } from '@thewrong/ui'
import { IconAction } from '@/features/songs/IconAction'
import type { TimingBlock, VocalNote } from '@/lib/api'
import { NoteCanvas } from './NoteCanvas'
import { formatTime } from './timeFormat'
import { besideRange, characterRange } from './timelineLogic'
import type { SyllableEdit } from './useSyllableEdit'
import type { SyllableView } from './useSyllableView'

export const SYLLABLE_ROW = {
  normal: { height: 'h-20', covered: '-bottom-[84px]' },
  short: { height: 'h-12', covered: '-bottom-[52px]' }
} as const

const SYLLABLE_TOOLS = {
  zoomIn: { label: '음절 줄 확대', icon: 'zoomIn', factor: 1 / 2 },
  zoomOut: { label: '음절 줄 축소', icon: 'zoomOut', factor: 2 }
} as const
const DISTRIBUTE = { label: '균등 분배', icon: 'distribute', description: '선택한 블록의 음절들을 같은 길이로 나눕니다.' } as const
const FLOATING_TOOL_WIDTH = 35
const FLOATING_TOOL_GAP = 10
const SYLLABLE_TOOLS_WIDTH = 56
export const FLOATING_TOOL_CHIP = 'rounded-control-mini bg-surface shadow-sm ring-1 ring-slate-300'
const PICKED_DISTRIBUTE = '고른 음절들을 같은 길이로 나눕니다.'

interface Row { compact: 'normal' | 'short'; width: number; editable: boolean }

export function syllableTools(block: TimingBlock, { picked, distribute }: SyllableEdit, bar: SyllableView, { compact, width, editable }: Row) {
  const range = characterRange(block)
  const description = picked ? PICKED_DISTRIBUTE : DISTRIBUTE.description
  const reason = !editable ? '저장하는 중에는 바꿀 수 없습니다.' : picked ? picked.last <= picked.first ? '음절을 두 개 이상 골라 주세요.' : null : block.chars.length < 2 ? '음절이 두 개 이상인 블록만 나눌 수 있습니다.' : null
  const beside = (count: number, reservedRight: number) => besideRange(range ?? [block.show, block.hide], bar.view, width, FLOATING_TOOL_WIDTH * count, FLOATING_TOOL_GAP, reservedRight)
  const withZoom = beside(1 + Object.keys(SYLLABLE_TOOLS).length, 0)
  return {
    withZoom,
    left: withZoom ?? beside(1, compact === 'short' ? SYLLABLE_TOOLS_WIDTH : 0),
    distribute: <IconAction {...DISTRIBUTE} compact label={picked && picked.last > picked.first ? `균등 분배(음절 ${picked.last - picked.first + 1}개)` : DISTRIBUTE.label} description={description} disabled={reason !== null} reason={reason && `${description} ${reason}`} onClick={distribute} />,
    zoom: (dense: boolean) => Object.values(SYLLABLE_TOOLS).map(({ factor, ...tool }) => <IconAction key={tool.icon} {...tool} compact={!dense} dense={dense} disabled={!range} reason={range ? null : '글자가 없는 블록입니다.'} onClick={() => bar.zoomBy(factor)} />)
  }
}

export function syllableRow({ block, notes, tools }: { block: TimingBlock; notes: VocalNote[]; tools: ReturnType<typeof syllableTools> }, { picked, char, boundary, band, revealFocused }: SyllableEdit, bar: SyllableView, { compact, editable }: Row) {
  const span = bar.view[1] - bar.view[0]
  const percent = (time: number) => (time - bar.view[0]) / span * 100
  return <div className="group relative shrink-0">
    <div ref={bar.barRef} className={`relative ${SYLLABLE_ROW[compact].height} touch-none overflow-clip rounded bg-brand-50`} aria-label="선택 블록 글자 경계"
    onPointerDown={(event) => band.begin(event, block)}
    onPointerMove={(event) => band.move(event, block)}
    onPointerUp={band.end}
    onPointerCancel={band.cancel} onLostPointerCapture={() => { band.cancel(); bar.release() }}>
    {tools.withZoom === null && <div role="group" aria-label="음절 줄 도구" className={`absolute bottom-1 right-1 z-10 flex opacity-0 group-hover:opacity-100 has-focus-visible:opacity-100 ${FLOATING_TOOL_CHIP}`} onMouseDown={(event) => event.preventDefault()}>
      {tools.zoom(true)}
    </div>}
    {notes.length > 0 && <NoteCanvas notes={notes} view={bar.view} />}
    {band.range && <div className="pointer-events-none absolute inset-y-0 bg-brand-400/30" style={{ left: `${percent(Math.min(band.range.from, band.range.to))}%`, width: `${Math.abs(band.range.to - band.range.from) / span * 100}%` }} />}
    {block.chars.map((item, index) => { const chosen = picked !== null && index >= picked.first && index <= picked.last; return <div key={index} data-char-selected={chosen || undefined} className={`absolute inset-y-1 border text-center text-xs mix-blend-multiply ${chosen ? 'border-brand-800 bg-brand-300' : 'border-brand-400 bg-brand-100'}`} style={{ left: `${percent(item.start)}%`, width: `${Math.max(0, (item.end - item.start) / span * 100)}%` }}>
      <UnstyledButton focusRing="inset" disabled={!editable} aria-label={`${index + 1}번째 글자 ${item.text} ${formatTime(item.start)}부터 ${formatTime(item.end)}까지`} aria-pressed={chosen} className="flex h-full w-full touch-none cursor-grab items-start justify-center overflow-hidden" onFocus={(event) => revealFocused(event, [item.start, item.end])} onPointerDown={(event) => char.begin(event, block, index)} onPointerMove={char.move} onPointerUp={char.end} onPointerCancel={char.cancel} onLostPointerCapture={char.lose} onKeyDown={(event) => char.key(event, block, index)}>{item.text}</UnstyledButton>
      {(['start', 'end'] as const).map((edge) => <UnstyledButton key={edge} focusRing="inset" aria-label={`${index + 1}번째 글자 ${edge === 'start' ? '시작' : '끝'} 경계`} className={`absolute -inset-y-1 w-3 touch-none cursor-ew-resize rounded bg-brand-600/70 bg-clip-content px-[5px] hover:bg-clip-border ${edge === 'start' ? '-left-1.5' : '-right-1.5'}`} onFocus={(event) => revealFocused(event, [item[edge], item[edge]])} onPointerDown={boundary.begin} onPointerMove={(event) => boundary.move(event, block, index, edge)} onKeyDown={(event) => boundary.key(event, block, index, edge)} />)}</div> })}
  </div>
    {tools.left !== null && <div data-floating-tool="distribute" data-floating-place="beside" role={tools.withZoom === null ? undefined : 'group'} aria-label={tools.withZoom === null ? undefined : '음절 줄 도구'} className={`absolute top-1 z-20 flex ${FLOATING_TOOL_CHIP}`} style={{ left: tools.left }} onMouseDown={(event) => event.preventDefault()}>{tools.distribute}{tools.withZoom !== null && tools.zoom(false)}</div>}
  </div>
}
