import { Button } from '@thewrong/ui'
import { Check } from 'lucide-react'
import type { ReactNode } from 'react'
import type { LyricsBlock } from '@/lib/api'
import { syllables, syllablesMatch, toggleRuby, type RubyChoice } from './lyricsEditorLogic'

export function RubyPreview({ block, choice, onChange }: { block: LyricsBlock; choice: RubyChoice; onChange: (choice: RubyChoice) => void }) {
  const chars = Array.from(block.original)
  const nodes: ReactNode[] = []
  let offset = 0
  block.ruby.forEach((group, groupIndex) => {
    nodes.push(chars.slice(offset, group.kanji_start).join(''))
    const uncertain = group.uncertain && !choice.confirmed[groupIndex]
    const count = choice.selected[groupIndex]
    const kana = (start: number, end: number) => chars.slice(start, end).map((char, i) => {
      const position = start - group.start + i
      return <button key={position} type="button" aria-label={`${block.number}번째 블록 ${groupIndex + 1}번째 한자 묶음의 루비 경계 ${position + 1}`} aria-pressed={position < count} className={`cursor-pointer rounded-sm ${uncertain ? 'border-b-2 border-dashed border-amber-600 text-amber-800' : 'hover:bg-indigo-100'}`} onClick={() => onChange(toggleRuby(choice, groupIndex, position))}>{char}</button>
    })
    nodes.push(<span key={group.kanji_start}><ruby><span>{chars.slice(group.kanji_start, group.kanji_end).join('')}</span><rt>{kana(group.start, group.start + count)}</rt></ruby>{kana(group.start + count, group.end)}</span>)
    offset = group.end
  })
  nodes.push(chars.slice(offset).join(''))
  const remaining = choice.confirmed.filter((value) => !value).length
  const count = syllables(block, choice)
  const matches = syllablesMatch(block, choice)
  return <article className="space-y-3 rounded-xl border border-slate-200 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><strong>{block.number}번째 블록</strong><span className={`text-sm ${matches ? 'text-emerald-700' : 'text-amber-700'}`}>{matches ? '✓' : '차이'} 원문 약 {count}음절 · 발음 {block.pronunciation_syllables}음절</span></div>
    <p className="break-words text-2xl leading-loose">{nodes}</p><p className="text-sm text-slate-600">{block.pronunciation}</p>{block.translation && <p className="text-sm text-slate-500">{block.translation}</p>}
    {remaining > 0 && <div className="flex items-center justify-between gap-2"><span className="text-sm text-amber-800">추정 {remaining}곳</span><Button type="button" size="small" variant="secondary" appearance="outlined" aria-label={`${block.number}번째 블록 추정 확정`} onClick={() => onChange({ ...choice, confirmed: choice.confirmed.map(() => true) })}><Check size={16} aria-hidden="true" />확정</Button></div>}
  </article>
}
