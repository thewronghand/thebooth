import type { LyricsEditorState, LyricsFormat, ParsedLyrics } from '@/lib/api'

// 블록의 한자 묶음마다 루비로 올린 가나 수. 추정이든 사용자가 고친 값이든 지금 보이는 값을 그대로 저장·결과에 쓴다
export interface RubyChoice { selected: number[] }

export function initialChoices(parsed: ParsedLyrics, saved?: LyricsEditorState): RubyChoice[] {
  return parsed.blocks.map((block, index) => {
    const previous = saved?.blocks[index]?.ruby
    const valid = previous?.length === block.ruby.length && previous.every((value, i) => Number.isInteger(value) && value >= 0 && value <= block.ruby[i].end - block.ruby[i].start)
    return { selected: valid ? [...previous] : block.ruby.map((group) => group.selected) }
  })
}

export function toggleRuby(choice: RubyChoice, group: number, position: number): RubyChoice {
  const selected = [...choice.selected]
  selected[group] = selected[group] === position + 1 ? position : position + 1
  return { selected }
}

export function saveBody(text: string, language: string, choices: RubyChoice[], ruby = false, format: LyricsFormat = 'auto'): LyricsEditorState {
  return { text, language, ruby, format, blocks: choices.map((choice) => ({ ruby: choice.selected })) }
}
