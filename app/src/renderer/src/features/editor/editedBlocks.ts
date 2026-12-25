import type { TimingBlock, TimingProblem } from '@/lib/api'
import { blockIssues, characterRange, type Drafts } from './timelineLogic'

export function editedBlocks(rows: TimingBlock[], drafts: Drafts, problems: TimingProblem[], selected: number | null) {
  const blocks = rows.map((row) => drafts[row.index] ?? row)
  const resetIndices = new Set(Object.entries(drafts).filter(([, value]) => value === null).map(([index]) => Number(index)))
  const block = blocks.find((row) => row.index === selected)
  const range = block && characterRange(block)
  const selectedIssues = block ? blockIssues(blocks, drafts, problems).of(block.index) : []
  const needsAttention = blocks.filter((row) => row.issue && !row.resolved)
  const nextAttention = needsAttention.find((row) => row.index > (selected ?? -1)) ?? needsAttention[0]
  return { blocks, resetIndices, block, range, selectedIssues, needsAttention, nextAttention }
}
