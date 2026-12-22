import type { ReactNode } from 'react'
import type { ReleaseNotes } from '@shared/ipc'

type Block = { kind: 'heading' | 'paragraph'; text: string } | { kind: 'list'; items: string[] }

export function parseChanges(changes: string): Block[] {
  const blocks: Block[] = []
  for (const line of changes.split('\n').map((item) => item.trim()).filter(Boolean)) {
    const item = /^[-*] (.+)$/.exec(line)?.[1]
    const heading = /^#{3,} (.+)$/.exec(line)?.[1] ?? /^\*\*([^*]+)\*\*$/.exec(line)?.[1]
    const last = blocks.at(-1)
    if (item && last?.kind === 'list') last.items.push(item)
    else if (item) blocks.push({ kind: 'list', items: [item] })
    else blocks.push(heading ? { kind: 'heading', text: heading } : { kind: 'paragraph', text: line })
  }
  return blocks
}

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, index) => {
    if (/^\*\*.+\*\*$/.test(part)) return <strong key={index} className="font-semibold">{part.slice(2, -2)}</strong>
    if (/^`.+`$/.test(part)) return <code key={index}>{part.slice(1, -1)}</code>
    return part
  })
}

function renderBlock(block: Block, index: number): ReactNode {
  if (block.kind === 'list') return <ul key={index} className="list-disc space-y-1.5 pl-5">{block.items.map((item, position) => <li key={position}>{inline(item)}</li>)}</ul>
  if (block.kind === 'heading') return <h5 key={index} className="pt-1 font-medium">{inline(block.text)}</h5>
  return <p key={index}>{inline(block.text)}</p>
}

export function ReleaseNotesList({ notes }: { notes: ReleaseNotes[] }) {
  return notes.map(({ version, changes }) => <section key={version} className="space-y-2 break-keep break-words leading-relaxed text-slate-700">
    <h4 className="font-semibold text-slate-900">{version}에서 바뀐 점</h4>
    {parseChanges(changes).map(renderBlock)}
  </section>)
}
