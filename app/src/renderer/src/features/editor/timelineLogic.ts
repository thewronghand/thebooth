import type { TimedCharacter, TimingBlock, TimingProblem, TimingUpdate } from '@/lib/api'

export type Drafts = Record<number, TimingBlock | null>
export type SlotProblem = 'error' | 'warning'
const MIN_CHAR = 0.02
const EPSILON = 1e-9

export function characterRange(block: TimingBlock): [number, number] | null {
  const first = block.chars[0]; const last = block.chars.at(-1)
  return first && last ? [first.start, last.end] : null
}

export type BlockRow = { row: number; crowded: boolean }

export function blockRows(blocks: TimingBlock[]): Map<number, BlockRow> {
  const result = new Map<number, BlockRow>()
  for (const slot of [0, 1]) {
    const placed: { range: [number, number]; row: number; index: number }[] = []
    for (const block of blocks) {
      const range = characterRange(block)
      if (!range || block.index % 2 !== slot) continue
      const overlapping = placed.filter((other) => other.range[0] < range[1] - EPSILON && range[0] < other.range[1] - EPSILON)
      const taken = new Set(overlapping.map((other) => other.row))
      let row = 0
      while (taken.has(row)) row += 1
      for (const other of overlapping) result.set(other.index, { row: other.row, crowded: true })
      result.set(block.index, { row, crowded: overlapping.length > 0 })
      placed.push({ range, row, index: block.index })
    }
  }
  return result
}

type Measure = readonly [percent: number, pixels: number]
const HALF: Measure = [12.5, 14]
const FULL: Measure = [25, 28]
const SLOTS = [{ top: 4, steps: [0, 1, 2] }, { top: 66, steps: [0, 1, -1] }] as const

function blockBox(index: number, { row, crowded }: BlockRow): { top: number; step: number; size: Measure } {
  const { top, steps } = SLOTS[index % 2 === 0 ? 0 : 1]
  return crowded ? { top, step: steps[Math.min(row, steps.length - 1)], size: HALF } : { top, step: 0, size: FULL }
}

export function blockStyle(index: number, place: BlockRow): { top: string; height: string } {
  const { top, step, size } = blockBox(index, place)
  const css = ([percent, pixels]: Measure) => `max(${percent}%, ${pixels}px)`
  return { top: `calc(${top}% + ${step} * ${css(HALF)})`, height: css(size) }
}

export function blockSpan(index: number, place: BlockRow, trackHeight: number): [number, number] {
  const { top, step, size } = blockBox(index, place)
  const pixels = ([percent, least]: Measure) => Math.max(percent / 100 * trackHeight, least)
  const start = top / 100 * trackHeight + step * pixels(HALF)
  return [start, start + pixels(size)]
}

export function snapDelta(edges: number[], targets: number[], delta: number, reach: number): number {
  let snapped = delta
  let nearest = reach
  for (const edge of edges) for (const target of targets) {
    const distance = Math.abs(edge + delta - target)
    if (distance < nearest) { nearest = distance; snapped = target - edge }
  }
  return snapped
}

export function touching(edges: number[], targets: number[]): number | null {
  return targets.find((target) => edges.some((edge) => Math.abs(edge - target) < 1e-6)) ?? null
}

export function outerRange(blocks: TimingBlock[]): [number, number] | null {
  const ranges = blocks.map(characterRange).filter((range): range is [number, number] => range !== null)
  return ranges.length ? [Math.min(...ranges.map((range) => range[0])), Math.max(...ranges.map((range) => range[1]))] : null
}

export function besideRange(range: [number, number], view: [number, number], width: number, size: number, gap: number, reservedRight = 0): number | null {
  const toPixel = (time: number) => (time - view[0]) / (view[1] - view[0]) * width
  const limit = width - reservedRight
  const after = Math.max(0, toPixel(range[1])) + gap
  if (after + size <= limit) return after
  const before = Math.min(limit, toPixel(range[0])) - gap - size
  return before >= 0 ? before : null
}

export function moveBlock(block: TimingBlock, delta: number, duration: number): TimingBlock {
  const range = characterRange(block)
  if (!range) return block
  const amount = Math.max(-range[0], Math.min(duration - range[1], delta))
  if (!Number.isFinite(amount) || Math.abs(amount) < EPSILON) return block
  return { ...block, show: Math.max(0, block.show + amount), hide: block.hide + amount,
    chars: block.chars.map((char) => ({ ...char, start: char.start + amount, end: char.end + amount })) }
}

function shrinkEnd(chars: TimedCharacter[], end: number): TimedCharacter[] {
  const result = chars.map((char) => ({ ...char }))
  const last = result[result.length - 1]
  const start = result[0].start
  end = Math.max(end, start + result.length * MIN_CHAR)
  if (end - last.start >= MIN_CHAR - EPSILON) { last.end = end; return result }
  const segments: { length: number; minimum: number }[] = []
  for (let index = 0; index < result.length - 1; index += 1) {
    const length = result[index].end - result[index].start
    segments.push({ length, minimum: Math.min(MIN_CHAR, length) })
    segments.push({ length: Math.max(0, result[index + 1].start - result[index].end), minimum: 0 })
  }
  const target = end - MIN_CHAR - start
  const frozen = new Set<number>()
  let scale = 1
  for (;;) {
    let fixed = 0; let free = 0
    segments.forEach((segment, index) => { if (frozen.has(index)) fixed += segment.minimum; else free += segment.length })
    scale = free > 0 ? Math.max(0, (target - fixed) / free) : 0
    const next = segments.findIndex((segment, index) => !frozen.has(index) && segment.length * scale < segment.minimum)
    if (next < 0) break
    segments.forEach((segment, index) => { if (segment.length * scale < segment.minimum) frozen.add(index) })
  }
  let cursor = start
  for (let index = 0; index < result.length - 1; index += 1) {
    const [char, gap] = [segments[index * 2], segments[index * 2 + 1]]
    result[index].start = cursor
    cursor += frozen.has(index * 2) ? char.minimum : char.length * scale
    result[index].end = cursor
    cursor += frozen.has(index * 2 + 1) ? gap.minimum : gap.length * scale
  }
  last.start = end - MIN_CHAR; last.end = end
  return result
}

function mirror(chars: TimedCharacter[]): TimedCharacter[] {
  return chars.map((char) => ({ ...char, start: -char.end, end: -char.start })).reverse()
}

function stretch(chars: TimedCharacter[], from: [number, number], to: [number, number]): TimedCharacter[] {
  const scale = (to[1] - to[0]) / (from[1] - from[0])
  return chars.map((char) => ({ ...char, start: to[0] + (char.start - from[0]) * scale, end: to[0] + (char.end - from[0]) * scale }))
}

export function resizeBlock(block: TimingBlock, start: number, end: number, duration: number): TimingBlock {
  const range = characterRange(block)
  if (!range || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > duration || range[1] <= range[0]) return block
  if (Math.abs(start - range[0]) < EPSILON && Math.abs(end - range[1]) < EPSILON) return block
  let chars = block.chars
  if (start < range[0]) chars = stretch(chars, range, [start, range[1]])
  else if (start > range[0]) chars = mirror(shrinkEnd(mirror(chars), -start))
  const middle = characterRange({ ...block, chars })!
  if (end > middle[1]) chars = stretch(chars, middle, [middle[0], end])
  else if (end < middle[1]) chars = shrinkEnd(chars, end)
  if (chars[0].start < 0) chars = chars.map((char, index) => index === 0 ? { ...char, start: 0 } : char)
  const [first, last] = characterRange({ ...block, chars })!
  return { ...block, show: Math.max(0, Math.min(first, block.show + first - range[0])), hide: Math.max(last, block.hide + last - range[1]), chars }
}

export function resizeBlockExactly(block: TimingBlock, start: number, end: number, duration: number): TimingBlock | null {
  const next = resizeBlock(block, start, end, duration)
  const range = characterRange(next)
  return range && Math.abs(range[0] - start) < 1e-6 && Math.abs(range[1] - end) < 1e-6 ? next : null
}

export function moveBlocks(blocks: TimingBlock[], delta: number, duration: number): TimingBlock[] {
  const range = outerRange(blocks)
  if (!range) return blocks
  const amount = Math.max(-range[0], Math.min(duration - range[1], delta))
  return blocks.map((block) => moveBlock(block, amount, duration))
}

function withChars(block: TimingBlock, chars: TimedCharacter[]): TimingBlock {
  return { ...block, chars, show: Math.min(block.show, chars[0].start), hide: Math.max(block.hide, chars[chars.length - 1].end) }
}

export function moveCharacters(block: TimingBlock, first: number, last: number, delta: number, duration: number): TimingBlock {
  const chars = block.chars
  if (!Number.isFinite(delta) || first < 0 || last >= chars.length || first > last) return block
  const lower = first > 0 ? chars[first - 1].end : 0
  const upper = last < chars.length - 1 ? chars[last + 1].start : duration
  const amount = Math.max(Math.min(0, lower - chars[first].start), Math.min(Math.max(0, upper - chars[last].end), delta))
  if (Math.abs(amount) < EPSILON) return block
  return withChars(block, chars.map((char, index) => index >= first && index <= last ? { ...char, start: char.start + amount, end: char.end + amount } : char))
}

export function distributeCharacters(block: TimingBlock, first: number, last: number): TimingBlock | null {
  const chars = block.chars
  if (first < 0 || last >= chars.length || first >= last) return null
  const start = chars[first].start
  const length = (chars[last].end - start) / (last - first + 1)
  if (length < MIN_CHAR - EPSILON) return null
  return withChars(block, chars.map((char, index) => index >= first && index <= last ? { ...char, start: start + (index - first) * length, end: index === last ? chars[last].end : start + (index - first + 1) * length } : char))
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
    const firstBefore = firstPassRange(previous, drafts)
    const firstAfter = firstPassRange(current, drafts)
    const firstInvalid = firstBefore && firstAfter && outputShow(firstAfter[0], firstBefore[1]).show > firstAfter[1]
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

export interface BlockIssues { of: (index: number) => TimingProblem[]; level: (index: number) => SlotProblem | undefined }

export function blockIssues(blocks: TimingBlock[], drafts: Drafts, problems: TimingProblem[]): BlockIssues {
  const local = sameSlotIssues(blocks, drafts)
  const of = (index: number) => [...problems.filter((item) => item.index === index), ...local.filter((item) => item.index === index && !problems.some((server) => server.index === index && server.code === item.code))]
  return {
    of,
    level: (index) => {
      const issues = of(index)
      return issues.some((item) => item.level === 'error') ? 'error' : issues.some((item) => item.level === 'warning') ? 'warning' : undefined
    }
  }
}

export function draftUpdates(drafts: Drafts): TimingUpdate[] {
  return Object.entries(drafts).map(([key, block]): TimingUpdate => {
    const index = Number(key)
    if (!block || block.chars.length === 0) return { index }
    const chars: [number, number][] = block.chars.map((char) => [char.start, char.end])
    return { index, span: [chars[0][0], chars[chars.length - 1][1]], chars }
  }).sort((a, b) => a.index - b.index)
}

const MIN_WINDOW = 2
export const MIN_SYLLABLE_WINDOW = 0.5

export function windowAt(start: number, width: number, duration: number, minimum = MIN_WINDOW): [number, number] {
  const length = Math.min(duration, Math.max(Math.min(minimum, duration), width))
  const left = Math.max(0, Math.min(start, duration - length))
  return [left, left + length]
}

export function zoomAround(view: [number, number], factor: number, center: number, duration: number, minimum = MIN_WINDOW): [number, number] {
  const span = view[1] - view[0]
  const next = Math.min(duration, Math.max(Math.min(minimum, duration), span * factor))
  return windowAt(center - next * (center - view[0]) / span, next, duration, minimum)
}

export interface SyllableZoom { base: number; block: number; view: [number, number] }
const sameSpan = (a: number, b: number) => Math.abs(a - b) < 1e-6
const sameView = (a: [number, number], b: [number, number]) => sameSpan(a[0], b[0]) && sameSpan(a[1], b[1])
const spanOf = (view: [number, number]) => view[1] - view[0]

export function syllableZoomAt(next: [number, number], previous: [number, number], timeline: [number, number], block: number): SyllableZoom | null {
  const base = spanOf(timeline)
  const before = spanOf(previous) - base
  const after = spanOf(next) - base
  const crossed = !sameSpan(before, 0) && before * after <= 0
  return sameSpan(after, 0) || crossed ? null : { base, block, view: next }
}

export function keepSyllableZoom(zoom: SyllableZoom, timeline: [number, number], block: number, range: [number, number], duration: number, held = false): SyllableZoom | null {
  if (!sameSpan(zoom.base, spanOf(timeline))) return null
  if (held) return zoom
  const [from, to] = zoom.view
  const changed = zoom.block !== block
  const visible = changed ? range[0] >= from && range[1] <= to : range[1] > from && range[0] < to
  const span = to - from
  const length = range[1] - range[0]
  const view = visible ? zoom.view : windowAt(length > span ? range[0] : range[0] - (span - length) / 2, span, duration, MIN_SYLLABLE_WINDOW)
  if (sameView(view, zoom.view)) return changed ? { ...zoom, block } : zoom
  return { ...zoom, block, view }
}

export function panKeeping(view: [number, number], delta: number, range: [number, number], duration: number): [number, number] {
  const span = spanOf(view)
  const visible = Math.min(span, range[1] - range[0]) * 0.1
  const start = Math.max(range[0] + visible - span, Math.min(range[1] - visible, view[0] + delta))
  return windowAt(start, span, duration, MIN_SYLLABLE_WINDOW)
}

export function revealRange(view: [number, number], range: [number, number], duration: number): [number, number] {
  if (range[0] >= view[0] && range[1] <= view[1]) return view
  const span = spanOf(view)
  const margin = span * 0.05
  const start = range[0] < view[0] || range[1] - range[0] > span - 2 * margin ? range[0] - margin : range[1] + margin - span
  const next = windowAt(start, span, duration, MIN_SYLLABLE_WINDOW)
  return sameView(next, view) ? view : next
}

export function syllableCenter(view: [number, number], range: [number, number]): number {
  const from = Math.max(view[0], range[0]); const to = Math.min(view[1], range[1])
  return to > from ? (from + to) / 2 : (range[0] + range[1]) / 2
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
