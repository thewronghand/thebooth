import { useState, useSyncExternalStore } from 'react'
import { Spinner } from '@/components/Spinner'
import { IconAction } from '@/features/songs/IconAction'
import { PracticeFileError, type PracticeFile } from '@/features/practice/file/practiceFile'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { openPracticeFile } from './library'
import { enterStage, leaveStage, type StoredSong } from './native'
import { practiceView, type PracticeView } from './practiceScreenSource'
import { phoneDesk } from './recording/phoneDesk'
import { PhoneResult } from './recording/PhoneResult'
import { Singing } from './Singing'
import { useBackButton } from './useBackButton'

const OPEN_FAILED = '곡을 열지 못했습니다.'

export function SingScreen({ song, onBack }: { song: StoredSong; onBack: () => void }) {
  const [opened, setOpened] = useState<{ file: PracticeFile; view: PracticeView } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [again, setAgain] = useState(false)
  const kept = useSyncExternalStore(phoneDesk.subscribe, () => phoneDesk.keptFor(song.id))
  const finished = kept !== null
  const upright = opened ? opened.view.upright !== null : null
  useBackButton(true, onBack)
  useAbortableEffect((signal) => {
    if (finished || upright === null) return
    void enterStage(upright)
    signal.addEventListener('abort', () => { void leaveStage() })
  }, [finished, upright])
  useAbortableEffect((signal) => {
    openPracticeFile(song.path).then((file) => {
      if (signal.aborted) return
      const view = practiceView(file)
      signal.addEventListener('abort', view.release)
      setOpened({ file: { ...file, background: { kind: 'solid' }, portrait: file.portrait && { ...file.portrait, media: {} } }, view })
    }).catch((reason: unknown) => { if (!signal.aborted) setError(reason instanceof PracticeFileError ? reason.message : OPEN_FAILED) })
  }, [song.path])

  function discard(next: () => void): void { phoneDesk.discard(song.id); next() }

  if (opened && kept) return <PhoneResult key={kept.id} file={opened.file} recording={kept} onBack={() => discard(onBack)} onDiscard={() => discard(() => setAgain(false))} onAgain={() => discard(() => setAgain(true))} />
  if (opened) return <Singing file={opened.file} view={opened.view} micOn={again} onBack={() => discard(onBack)} />
  return <section aria-label="부르기" className="relative flex h-full flex-col items-center justify-center gap-3 bg-black p-6 text-center">
    <span className="absolute top-2 left-[max(0.5rem,env(safe-area-inset-left))]"><IconAction label="곡 목록" icon="back" inverse touch onClick={onBack} /></span>
    <p className="max-w-full truncate text-xl font-bold">{song.title}</p>
    {error ? <p role="alert" className="text-rose-300">{error}</p> : <p role="status" className="flex items-center gap-2 text-sm"><Spinner className="[--color-primary-fg:white]" />곡을 여는 중</p>}
  </section>
}
