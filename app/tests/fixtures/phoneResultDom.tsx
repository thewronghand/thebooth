import { ko, LocaleProvider } from '@thewrong/ui'
import { createRoot } from 'react-dom/client'
import '@thewrong/ui/styles.css'
import '@/phone/phone.css'
import '@/themes.css'
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import type { KeptRecording } from '@/features/practice/recording/recordingStore'
import { applyLook, THEMES } from '@/features/theme/theme'
import { PhoneResult } from '@/phone/recording/PhoneResult'

const file = { title: '종이배', artist: null } as PracticeFile
const recording: KeptRecording = { id: 'one', songId: 'a', takes: [], frames: 0, cut: false, exported: null, exporting: false, scoreError: null }
createRoot(document.getElementById('root')!).render(<LocaleProvider messages={ko}><div className="stage h-full text-white"><PhoneResult file={file} recording={recording} onBack={() => {}} onDiscard={() => {}} onAgain={() => {}} /></div></LocaleProvider>)

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))

function measure() {
  const controls = document.querySelector('[aria-label="녹음 조작"]')!
  const row = controls.lastElementChild!
  const items = [...row.children].flatMap((group) => [...group.children]).map((item) => ({ name: item.textContent || item.getAttribute('aria-label') || item.tagName, box: item.getBoundingClientRect() })).filter(({ box }) => box.width > 0)
  const overlaps = items.flatMap((a, index) => items.slice(index + 1).filter((b) => Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 0.5 && Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 0.5).map((b) => `${a.name} × ${b.name}`))
  const edge = row.getBoundingClientRect()
  const score = controls.previousElementSibling!
  const panel = score.querySelector('[aria-label="최종 점수"]')?.closest('.ui-scrollbar') ?? score
  panel.scrollTop = 0
  const hiddenTop = panel.getBoundingClientRect().top - panel.firstElementChild!.getBoundingClientRect().top
  panel.scrollTop = panel.scrollHeight
  const hiddenBottom = panel.lastElementChild!.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom
  return {
    count: items.length, overlaps, outside: items.filter(({ box }) => box.right > edge.right + 0.5).map(({ name }) => name),
    lines: edge.height > 60 ? 2 : 1, hiddenTop, hiddenBottom
  }
}

async function measureThemes() {
  const measured = []
  for (const { value: theme } of THEMES) {
    applyLook({ theme, mode: 'light' })
    await nextFrame(); await document.fonts.ready; await nextFrame()
    measured.push({ theme, ...measure() })
  }
  return measured
}

export type PhoneResultLayout = Awaited<ReturnType<typeof measureThemes>>[number]
Object.assign(window, { measureThemes })
