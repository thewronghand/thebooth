import type { ReactNode } from 'react'
import type { LyricsBlock } from '@/lib/api'
import { toggleRuby, type RubyChoice } from './lyricsEditorLogic'

/**
 * 서버 추정이 불확실한 한자 묶음의 가나에 약한 점선 밑줄을 긋는다. 사용자가 한 번 고친 묶음(edited)은 긋지 않는다 — 화면 표시만, 저장 형식과 무관.
 * 참고 표시라 대비를 일부러 낮췄다(slate-400, 흰 배경에서 약 2.4:1).
 * 점선을 붙였다 떼면 버튼 높이가 1px 바뀌어 줄이 흔들리므로, 모든 가나에 점선 테두리를 두고 색만 투명↔slate-400으로 바꾼다.
 */
export const KANA_BORDER_CLASS_NAME = 'border-b border-dashed'
export const UNCERTAIN_CLASS_NAME = 'border-slate-400'
const CERTAIN_CLASS_NAME = 'border-transparent'

export function RubyPreview({ block, choice, edited, onChange }: { block: LyricsBlock; choice: RubyChoice; edited?: ReadonlySet<number>; onChange: (choice: RubyChoice, group: number) => void }) {
  const chars = Array.from(block.original)
  const nodes: ReactNode[] = []
  let offset = 0
  block.ruby.forEach((group, groupIndex) => {
    nodes.push(chars.slice(offset, group.kanji_start).join(''))
    const count = choice.selected[groupIndex]
    const uncertain = group.uncertain && !edited?.has(groupIndex)
    const kana = (start: number, end: number) => chars.slice(start, end).map((char, i) => {
      const position = start - group.start + i
      return <button key={position} type="button" aria-label={`${block.number}번째 블록 ${groupIndex + 1}번째 한자 묶음의 루비 경계 ${position + 1}`} aria-pressed={position < count} className={`cursor-pointer rounded-sm hover:bg-indigo-100 ${KANA_BORDER_CLASS_NAME} ${uncertain ? UNCERTAIN_CLASS_NAME : CERTAIN_CLASS_NAME}`} onClick={() => onChange(toggleRuby(choice, groupIndex, position), groupIndex)}>{char}</button>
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
