import type { LyricsBlock, LyricsEditorState, LyricsFormat, ParsedLyrics } from '@/lib/api'

export interface RubyChoice { selected: number[]; confirmed: boolean[] }

export function initialChoices(parsed: ParsedLyrics, saved?: LyricsEditorState): RubyChoice[] {
  return parsed.blocks.map((block, index) => {
    const previous = saved?.blocks[index]?.ruby
    const valid = previous?.length === block.ruby.length && previous.every((value, i) => Number.isInteger(value) && value >= 0 && value <= block.ruby[i].end - block.ruby[i].start)
    return {
      selected: valid ? [...previous] : block.ruby.map((group) => group.selected),
      confirmed: block.ruby.map((group) => Boolean(valid) || !group.uncertain)
    }
  })
}

export function toggleRuby(choice: RubyChoice, group: number, position: number): RubyChoice {
  const selected = [...choice.selected]
  const confirmed = [...choice.confirmed]
  selected[group] = selected[group] === position + 1 ? position : position + 1
  confirmed[group] = true
  return { selected, confirmed }
}

// 루비가 없는 한자 묶음은 읽기 추정치(reading)만큼 발음 음절을 더한다 — 서버 추정과 같은 기준
export function syllables(block: LyricsBlock, choice: RubyChoice): number {
  return block.ruby.reduce((count, group, i) => count +
    ((choice.selected[i] === 0 ? 1 : 0) - (group.selected === 0 ? 1 : 0)) * group.reading, block.syllables)
}

// 읽기 추정치가 근사라 한 음절 차이까지는 맞는 것으로 본다
export function syllablesMatch(block: LyricsBlock, choice: RubyChoice): boolean {
  return Math.abs(syllables(block, choice) - block.pronunciation_syllables) <= 1
}

export function saveBody(text: string, language: string, choices: RubyChoice[], ruby = false, format: LyricsFormat = 'auto'): LyricsEditorState {
  return { text, language, ruby, format, blocks: choices.map((choice) => ({ ruby: choice.selected })) }
}
