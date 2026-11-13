import type { LyricsBlock, LyricsEditorState, LyricsFormat, ParsedLyrics, TimedCharacter } from '@/lib/api'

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

// 루비 확인 단계는 사용자가 루비 처리를 켠 일본어 세 줄 형식에서만 거친다
export function nextStep(step: number, rubyStep: boolean, valid: boolean, timingReady: boolean): number {
  if (step === 0 && valid) return rubyStep ? 1 : timingReady ? 2 : 0
  if (step === 1 && timingReady) return 2
  return step
}

export function moveBoundary(chars: TimedCharacter[], index: number, edge: 'start' | 'end', time: number, show: number, hide: number): TimedCharacter[] {
  if (!Number.isFinite(time) || !chars[index]) return chars
  const result = chars.map((char) => ({ ...char }))
  const current = result[index]
  const minimum = 0.02
  if (edge === 'start') {
    const previous = result[index - 1]
    const shared = previous && Math.abs(previous.end - current.start) < 1e-7
    const lower = shared ? previous.start + minimum : previous?.end ?? show
    const upper = current.end - minimum
    if (lower > upper) return chars
    current.start = Math.max(lower, Math.min(upper, time))
    if (shared) previous.end = current.start
  } else {
    const next = result[index + 1]
    const shared = next && Math.abs(next.start - current.end) < 1e-7
    const lower = current.start + minimum
    const upper = shared ? next.end - minimum : next?.start ?? hide
    if (lower > upper) return chars
    current.end = Math.max(lower, Math.min(upper, time))
    if (shared) next.start = current.end
  }
  return result
}
