import { UnstyledButton } from '@thewrong/ui'
import type { ReactNode } from 'react'
import type { LyricsBlock } from '@/lib/api'
import { toggleRuby, type RubyChoice } from './lyricsEditorLogic'

export const KANA_BORDER_CLASS_NAME = 'border-b border-dashed'
export const UNCERTAIN_CLASS_NAME = 'border-slate-400'
const CERTAIN_CLASS_NAME = 'border-transparent'

export function RubyPreview({ block, choice, editedGroups, onChange }: { block: LyricsBlock; choice: RubyChoice; editedGroups?: ReadonlySet<number>; onChange: (choice: RubyChoice, group: number) => void }) {
  const chars = Array.from(block.original)
  const nodes: ReactNode[] = []
  let offset = 0
  block.ruby.forEach((group, groupIndex) => {
    nodes.push(chars.slice(offset, group.kanji_start).join(''))
    const count = choice.selected[groupIndex]
    const uncertain = group.uncertain && !editedGroups?.has(groupIndex)
    const kana = (start: number, end: number) => chars.slice(start, end).map((char, i) => {
      const position = start - group.start + i
      return <UnstyledButton key={position} aria-label={`${block.number}번째 블록 ${groupIndex + 1}번째 한자 묶음의 루비 경계 ${position + 1}`} aria-pressed={position < count} className={`cursor-pointer rounded-sm hover:bg-brand-100 ${KANA_BORDER_CLASS_NAME} ${uncertain ? UNCERTAIN_CLASS_NAME : CERTAIN_CLASS_NAME}`} onClick={() => onChange(toggleRuby(choice, groupIndex, position), groupIndex)}>{char}</UnstyledButton>
    })
    nodes.push(<span key={group.kanji_start}><ruby><span>{chars.slice(group.kanji_start, group.kanji_end).join('')}</span><rt>{kana(group.start, group.start + count)}</rt></ruby>{kana(group.start + count, group.end)}</span>)
    offset = group.end
  })
  nodes.push(chars.slice(offset).join(''))
  return <article className="space-y-3 rounded-xl border border-slate-200 p-4">
    <strong>{block.number}</strong>
    <p className="break-words text-2xl leading-loose">{nodes}</p><p className="text-sm text-slate-600">{block.pronunciation}</p>{block.translation && <p className="text-sm text-slate-500">{block.translation}</p>}
  </article>
}
