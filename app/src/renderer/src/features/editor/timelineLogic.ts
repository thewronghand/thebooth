import type { TimedCharacter, TimingBlock, TimingProblem, TimingUpdate } from '@/lib/api'

export type Drafts = Record<number, TimingBlock | null>
export type SlotProblem = 'error' | 'warning'
const MIN_CHAR = 0.02
const EPSILON = 1e-9

export function characterRange(block: TimingBlock): [number, number] | null {
  const first = block.chars[0]; const last = block.chars.at(-1)
  return first && last ? [first.start, last.end] : null
}

export function moveBlock(block: TimingBlock, delta: number, duration: number): TimingBlock {
  const range = characterRange(block)
  if (!range) return block
  const amount = Math.max(-range[0], Math.min(duration - range[1], delta))
  if (!Number.isFinite(amount) || Math.abs(amount) < EPSILON) return block
  return { ...block, show: Math.max(0, block.show + amount), hide: block.hide + amount,
    chars: block.chars.map((char) => ({ ...char, start: char.start + amount, end: char.end + amount })) }
}

// 시작과 끝은 표시 여유가 아닌 첫 글자 시작과 마지막 글자 끝이다.
export function resizeBlock(block: TimingBlock, start: number, end: number, duration: number): TimingBlock {
  const range = characterRange(block)
  if (!range || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > duration || end <= start || range[1] <= range[0]) return block
  if (Math.abs(start - range[0]) < EPSILON && Math.abs(end - range[1]) < EPSILON) return block
  const scale = (end - start) / (range[1] - range[0])
  const chars = block.chars.map((char) => ({ ...char, start: start + (char.start - range[0]) * scale, end: start + (char.end - range[0]) * scale }))
  if (chars.some((char) => char.end - char.start < MIN_CHAR - EPSILON)) return block
  return { ...block, show: Math.max(0, Math.min(start, block.show + start - range[0])), hide: Math.max(end, block.hide + end - range[1]), chars }
}

export function outputRange(block: TimingBlock, drafts: Drafts): [number, number] | null {
  if (Object.prototype.hasOwnProperty.call(drafts, block.index)) {
    const draft = drafts[block.index]
    if (draft) return characterRange(draft)
    if (block.auto_start !== undefined && block.auto_end !== undefined) return [block.auto_start, block.auto_end]
  } else if (block.output_start !== undefined && block.output_end !== undefined) return [block.output_start, block.output_end]
  return characterRange(block)
}

function firstPassRange(block: TimingBlock, drafts: Drafts): [number, number] | null {
  if (Object.prototype.hasOwnProperty.call(drafts, block.index) || (block.modified && block.span != null)) return outputRange(block, drafts)
  if (block.auto_start !== undefined && block.auto_end !== undefined) return [block.auto_start, block.auto_end]
  return outputRange(block, drafts)
}

function outputShow(start: number, previousEnd: number): { show: number; hide: number } {
  let hide = previousEnd + 0.6
  let show = Math.max(Math.max(start - 1, 0), hide)
  if (start - show < 0.2) { hide = Math.min(hide, Math.max(previousEnd, start - 0.2)); show = hide }
  return { show, hide }
}

export function sameSlotIssues(blocks: TimingBlock[], drafts: Drafts = {}): TimingProblem[] {
  const issues: TimingProblem[] = []
  const indexed = new Map(blocks.map((block) => [block.index, block]))
  for (const current of blocks) {
    const previous = indexed.get(current.index - 2)
    const before = previous && outputRange(previous, drafts)
    const after = outputRange(current, drafts)
    if (!previous || !before || !after) continue
    // 내보내기의 첫 계산은 span 없는 기존 chars를 제외하고 자동 시각을 사용한다.
    const firstBefore = firstPassRange(previous, drafts)
    const firstAfter = firstPassRange(current, drafts)
    const firstInvalid = firstBefore && firstAfter && outputShow(firstAfter[0], firstBefore[1]).show > firstAfter[1]
    // 두 계산 모두 subtitles._blocks와 같은 순서와 엄격한 show > end 비교를 사용한다.
    const originalHide = before[1] + 0.6
    const { show, hide } = outputShow(after[0], before[1])
    if (firstInvalid || show > after[1]) {
      issues.push({ index: previous.index, level: 'error', code: 'unplaceable', message: `${previous.index + 1}번째 블록 때문에 ${current.index + 1}번째 블록을 배치할 수 없습니다.` })
      issues.push({ index: current.index, level: 'error', code: 'unplaceable', message: `${current.index + 1}번째 블록의 표시 시간을 배치할 수 없습니다.` })
      continue
    }
    const shortened = originalHide - hide
    if (shortened > EPSILON && (previous.index in drafts || current.index in drafts)) {
      issues.push({ index: previous.index, level: 'warning', code: 'hide_shortened', seconds: Number(shortened.toFixed(3)), message: `${previous.index + 1}번째 블록이 ${shortened.toFixed(3)}초 일찍 사라집니다.` })
    }
    const late = show - after[0]
    if (late > EPSILON) issues.push({ index: current.index, level: 'warning', code: 'late_show', seconds: Number(late.toFixed(3)), message: `${current.index + 1}번째 블록이 ${late.toFixed(3)}초 늦게 나타납니다.` })
  }
  return issues
}

export function sameSlotProblems(blocks: TimingBlock[], drafts: Drafts = {}): Map<number, SlotProblem> {
  const result = new Map<number, SlotProblem>()
  for (const issue of sameSlotIssues(blocks, drafts)) if (result.get(issue.index) !== 'error') result.set(issue.index, issue.level)
  return result
}

export function draftUpdates(drafts: Drafts): TimingUpdate[] {
  return Object.entries(drafts).map(([key, block]): TimingUpdate => {
    const index = Number(key)
    if (!block || block.chars.length === 0) return { index }
    const chars: [number, number][] = block.chars.map((char) => [char.start, char.end])
    return { index, span: [chars[0][0], chars[chars.length - 1][1]], chars }
  }).sort((a, b) => a.index - b.index)
}

export function windowAt(start: number, width: number, duration: number): [number, number] {
  const length = Math.min(duration, Math.max(Math.min(2, duration), width))
  const left = Math.max(0, Math.min(start, duration - length))
  return [left, left + length]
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
