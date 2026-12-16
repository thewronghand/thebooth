import { useState } from 'react'
import { Spinner } from '@/components/Spinner'
import { IconAction } from '@/features/songs/IconAction'
import { PracticeFileError, type PracticeFile } from '@/features/practice/file/practiceFile'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { openPracticeFile } from './library'
import { enterStage, leaveStage, type StoredSong } from './native'
import { practiceView, type PracticeView } from './practiceScreenSource'
import { Singing } from './Singing'
import { useBackButton } from './useBackButton'

const OPEN_FAILED = '곡을 열지 못했습니다.'

export function SingScreen({ song, onBack }: { song: StoredSong; onBack: () => void }) {
  const [opened, setOpened] = useState<{ file: PracticeFile; view: PracticeView } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useBackButton(true, onBack)
  useAbortableEffect((signal) => {
    void enterStage()
    signal.addEventListener('abort', () => { void leaveStage() })
  }, [])
  useAbortableEffect((signal) => {
    openPracticeFile(song.path).then((file) => {
      if (signal.aborted) return
      const view = practiceView(file)
      signal.addEventListener('abort', view.release)
      setOpened({ file: { ...file, background: { kind: 'solid' } }, view })
    }).catch((reason: unknown) => { if (!signal.aborted) setError(reason instanceof PracticeFileError ? reason.message : OPEN_FAILED) })
  }, [song.path])

  if (opened) return <Singing file={opened.file} view={opened.view} onBack={onBack} />
  return <section aria-label="부르기" className="relative flex h-full flex-col items-center justify-center gap-3 bg-black p-6 text-center">
    <span className="absolute top-2 left-[max(0.5rem,env(safe-area-inset-left))]"><IconAction label="곡 목록" icon="back" inverse touch onClick={onBack} /></span>
    <p className="max-w-full truncate text-xl font-bold">{song.title}</p>
    {error ? <p role="alert" className="text-rose-300">{error}</p> : <p role="status" className="flex items-center gap-2 text-sm"><Spinner className="[--color-primary-fg:white]" />곡을 여는 중</p>}
  </section>
}
