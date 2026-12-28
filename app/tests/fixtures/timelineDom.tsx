import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import { Timeline } from '@/features/editor/Timeline'
import type { PitchSource } from '@/features/editor/usePitchEditor'
import type { Api, TimingBlock } from '@/lib/api'
import { timingBlock } from '../fixtures'
import { defaultMutes } from './lanes'
import { noPitch } from './pitch'

const query = new URLSearchParams(location.search)
const DURATION = Number(query.get('duration') ?? 10)
const COMPACT = query.get('compact') === 'short' ? 'short' : 'normal'
const LAST = query.get('last')?.split(',').map(Number) ?? [7, 8]
const line = (index: number, start: number, end: number): TimingBlock => (timingBlock({ index, key: `k${index}`, occurrence: 0, text: `가사 줄 ${index + 1}`, show: start, hide: end, modified: false, chars: [{ text: '가', start, end: (start + end) / 2 }, { text: '나', start: (start + end) / 2, end }] }))
const wave = { duration: DURATION, points: 2, values: [[-0.5, 0.5], [-0.2, 0.2]] as [number, number][] }
const api = { getWaveformRange: async () => wave, getWaveform: async () => wave } as unknown as Api
const noDrafts = {}
const pitch: PitchSource = { ...noPitch, notes: [[7, 7.5, 60]] }
const noResets = new Set<number>()

function Harness() {
  const [blocks, setBlocks] = useState(() => DURATION > 10 ? Array.from({ length: DURATION / 4 - 5 }, (_, index) => line(index, index * 4 + 8, index * 4 + 11)) : [line(0, 1, 2), line(1, 2.5, 3.5), line(2, 4, 5), line(3, LAST[0], LAST[1])])
  const [selected, setSelected] = useState<number | null>(null)
  const [snap, setSnap] = useState(true)
  return <Timeline api={api} songId="test" waveform={wave} mutes={defaultMutes} blocks={blocks} selected={selected} selectionVersion={0} editable busy={false} emptyState="empty" resetIndices={noResets} drafts={noDrafts} compact={COMPACT} fill={false} detailHeight={112} problems={[]} pitch={pitch} position={6} playing={false} snap={snap} stopped onSnapChange={setSnap} onSelect={setSelected} onChange={(change) => setBlocks((old) => old.map((block) => [change].flat().find((next) => next.index === block.index) ?? block))} onSeek={() => {}} onAddLyrics={() => {}} onShowLyrics={() => {}} />
}
createRoot(document.getElementById('root')!).render(<Harness />)

const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="상세 타임라인"] button[aria-label*="번째 블록 가사"]')]
const firstSyllable = () => document.querySelector('[aria-label="선택 블록 글자 경계"] button[aria-label^="1번째 글자"]')!.parentElement!
Object.assign(window, {
  timelineReady: async () => { for (let attempt = 0; attempt < 300 && buttons().length < 4; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 20)) },
  timelineFocus: (number: number) => { buttons()[number - 1].focus() },
  timelineProbe: () => {
    const fields = ['<input type="text">', '<input type="range">', '<button>버튼</button>']
    const block = buttons()[3]
    const at = block.getBoundingClientRect()
    return fields.map((html) => {
      const holder = document.createElement('div'); holder.innerHTML = html; document.body.append(holder)
      const field = holder.firstElementChild as HTMLElement; field.focus()
      const options = { bubbles: true, cancelable: true, pointerId: 1, clientX: at.left + 5, clientY: at.top + 5 }
      const capture = Element.prototype.setPointerCapture
      Element.prototype.setPointerCapture = () => {}
      block.dispatchEvent(new PointerEvent('pointerdown', options)); block.dispatchEvent(new PointerEvent('pointercancel', options))
      Element.prototype.setPointerCapture = capture
      const kept = document.activeElement === field
      holder.remove()
      return kept
    })
  },
  timelinePress: (name: string) => { document.querySelector<HTMLButtonElement>(`button[aria-label^="${name}"]`)!.click() },
  timelineNoteBar: () => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-vocal-notes]')
    if (!canvas) return null
    const sample = document.createElement('canvas').getContext('2d')!
    sample.fillStyle = getComputedStyle(canvas).getPropertyValue('--color-brand-400'); sample.fillRect(0, 0, 1, 1)
    const color = sample.getImageData(0, 0, 1, 1).data
    const { data, width } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    const columns: number[] = []
    for (let at = 0; at < data.length; at += 4) if (color.every((value, channel) => data[at + channel] === value)) columns.push(at / 4 % width)
    const box = canvas.getBoundingClientRect()
    const syllable = firstSyllable().getBoundingClientRect()
    const left = columns.reduce((least, column) => Math.min(least, column), width), right = columns.reduce((most, column) => Math.max(most, column), -1) + 1
    return { bar: [box.left + left / width * box.width, box.left + right / width * box.width], syllable: [syllable.left, syllable.right] }
  },
  timelineTooltip: () => document.querySelector('[role="tooltip"]')?.textContent ?? null,
  timelineFocusRing: (number: number) => {
    const button = buttons()[number - 1]; button.focus()
    const block = button.closest('div')!.getBoundingClientRect(), inner = button.getBoundingClientRect()
    const spread = (element: Element) => Math.max(0, ...[...getComputedStyle(element).boxShadow.matchAll(/ 0px 0px 0px (\d+)px/g)].map((match) => Number(match[1])))
    return { visible: button.matches(':focus-visible'), selected: spread(button.closest('div')!), focused: spread(button) - (inner.top - block.top) }
  },
  timelineSyllableTools: () => {
    const row = document.querySelector('[aria-label="선택 블록 글자 경계"]')!.getBoundingClientRect()
    const tools = document.querySelector('[aria-label="음절 줄 도구"]')!
    const zoomIn = tools.querySelector('button[aria-label="음절 줄 확대"]')!.getBoundingClientRect()
    return { shown: getComputedStyle(tools).opacity === '1', floating: tools.hasAttribute('data-floating-tool'), row: [row.left + 5, row.top + row.height / 2], zoomIn: [zoomIn.left + zoomIn.width / 2, zoomIn.top + zoomIn.height / 2], syllable: firstSyllable().getBoundingClientRect().width }
  },
  timelineToolBoxes: () => ['[data-floating-tool="distribute"]', '[aria-label="음절 줄 도구"]'].map((selector) => { const tools = document.querySelector(selector)!; const box = tools.getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, floating: tools.hasAttribute('data-floating-tool') } }),
  timelineDistributePlace: () => document.querySelector('[data-floating-tool="distribute"]')?.getAttribute('data-floating-place') ?? null,
  timelineFit: () => { document.querySelector<HTMLButtonElement>('button[aria-label^="곡 전체"]')!.click() },
  timelineState: () => {
    const track = document.querySelector('[aria-label="상세 타임라인"]')!.getBoundingClientRect()
    return {
      track: { x: track.left, y: track.top, width: track.width, height: track.height },
      focused: document.activeElement?.getAttribute('aria-label') ?? null,
      snapLine: document.querySelector('[data-snap-line]') !== null,
      marquee: document.querySelector('[data-marquee]') !== null,
      blocks: buttons().map((button) => {
        const block = button.closest('div')!; const box = block.getBoundingClientRect(); const inner = button.getBoundingClientRect()
        const match = /(\d+):(\d+\.\d+)부터 (\d+):(\d+\.\d+)까지/.exec(button.getAttribute('aria-label') ?? '')!
        return { start: Number(match[1]) * 60 + Number(match[2]), end: Number(match[3]) * 60 + Number(match[4]), grouped: block.dataset.grouped === 'true', x: box.left, y: box.top, width: box.width, height: box.height, filled: inner.top - box.top <= 1 && box.bottom - inner.bottom <= 1 && inner.bottom <= box.bottom && Math.abs(inner.left - box.left - 1) < 0.1 && Math.abs(box.right - inner.right - 1) < 0.1 }
      })
    }
  }
})
