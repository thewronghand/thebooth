import { toast } from '@thewrong/ui'
import { useRef, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { addedMessage, listSongs, registerAll, type Failure } from './library'
import { songs, stopWith, type ReceivedFile, type StoredSong } from './native'

const LIST_FAILED = '곡 목록을 읽지 못했습니다.'
const PICK_FAILED = '파일을 고르지 못했습니다.'
const ADDED_MS = 4000
const REMOVE_FAILED = '곡을 지우지 못했습니다.'

export function useSongLibrary(onOpening: () => void) {
  const [list, setList] = useState<StoredSong[] | null>(null)
  const [progress, setProgress] = useState<string | null>(null)
  const [failures, setFailures] = useState<Failure[]>([])
  const [error, setError] = useState<string | null>(null)
  const queue = useRef(Promise.resolve())

  async function refresh(): Promise<void> {
    try { setList(await listSongs()) }
    catch { setList((shown) => shown ?? []); setError(LIST_FAILED) }
  }
  async function add(files: readonly ReceivedFile[]): Promise<void> {
    const { added, failures: failed } = await registerAll(files, (done, total) => setProgress(total > 1 ? `등록 중 ${done + 1}/${total}` : '등록 중'))
    setProgress(null)
    setFailures((shown) => [...shown, ...failed])
    await refresh()
    if (added.length) toast.success(addedMessage(added), { duration: ADDED_MS })
  }
  function receive(files: readonly ReceivedFile[]): void {
    queue.current = queue.current.then(() => add(files))
  }
  const latest = useLatestRef({ receive, refresh, opening: () => { setProgress('복사 중'); onOpening() } })

  useAbortableEffect((signal) => {
    void latest.current.refresh()
    stopWith(signal, songs.addListener('opening', () => latest.current.opening()))
    stopWith(signal, songs.addListener('opened', ({ files }) => latest.current.receive(files)))
  }, [latest])

  return {
    list, progress, failures, error,
    receive,
    clearFailures: () => setFailures([]),
    pick: () => {
      setError(null)
      void songs.pick().then(({ files }) => { if (files.length) receive(files) }).catch(() => { setProgress(null); setError(PICK_FAILED) })
    },
    remove: (id: string) => {
      setError(null)
      void songs.remove({ id }).catch(() => setError(REMOVE_FAILED)).then(refresh)
    }
  }
}
