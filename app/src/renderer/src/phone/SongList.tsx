import { Button, Modal, UnstyledButton } from '@thewrong/ui'
import { useState } from 'react'
import { AppIcon } from '@/components/AppIcon'
import { Spinner } from '@/components/Spinner'
import { useConfirm } from '@/components/useConfirm'
import { IconAction } from '@/features/songs/IconAction'
import { clockTime } from './clockTime'
import { Licenses } from './Licenses'
import type { StoredSong } from './native'
import { QrScreen } from './QrScreen'
import { useBackButton } from './useBackButton'
import type { useSongLibrary } from './useSongLibrary'

interface Props { library: ReturnType<typeof useSongLibrary>; onOpen: (song: StoredSong) => void }

export function SongList({ library, onOpen }: Props) {
  const { list, progress, failures, error } = library
  const { confirm, cancel, dialog } = useConfirm()
  const [confirming, setConfirming] = useState(false)
  const [licenses, setLicenses] = useState(false)
  const [scanning, setScanning] = useState(false)
  useBackButton(confirming, cancel)
  useBackButton(failures.length > 0, library.clearFailures)

  async function remove(song: StoredSong): Promise<void> {
    setConfirming(true)
    const confirmed = await confirm({ title: '곡 삭제', message: `'${song.title}'을(를) 이 폰에서 지웁니다. 다시 부르려면 연습 파일을 다시 등록해야 합니다.`, action: '삭제' })
    setConfirming(false)
    if (confirmed) library.remove(song.id)
  }

  return <div className="flex h-full flex-col pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
    <header className="flex shrink-0 items-center gap-2 px-4 py-2">
      <AppIcon className="size-8" />
      <h1 className="min-w-0 flex-1 truncate text-lg font-bold">thebooth</h1>
      <IconAction label="오픈소스 라이선스" icon="info" inverse touch onClick={() => setLicenses(true)} />
      <IconAction label="QR로 받기" icon="qr" inverse touch disabled={progress !== null} onClick={() => setScanning(true)} />
      <IconAction label="연습 파일 등록" icon="plus" inverse primary touch disabled={progress !== null} onClick={library.pick} />
    </header>
    {progress && <p role="status" className="flex shrink-0 items-center gap-2 px-4 py-2 text-sm"><Spinner className="[--color-primary-fg:white]" />{progress}</p>}
    {error && <p role="alert" className="shrink-0 px-4 py-2 text-sm text-rose-300">{error}</p>}
    {list?.length === 0 && !progress && <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <p className="text-brand-200">등록한 곡이 없습니다.</p>
      <Button type="button" size="large" onClick={library.pick}>연습 파일 등록</Button>
    </div>}
    {list !== null && list.length > 0 && <ul className="min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
      {list.map((song) => <li key={song.id} className="flex items-center gap-1 border-b border-white/10 pr-2">
        <UnstyledButton focusRing="inset" className="flex min-h-16 min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left active:bg-white/10" onClick={() => onOpen(song)}>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-semibold">{song.title}</span>
            {song.artist && <span className="truncate text-sm text-brand-200">{song.artist}</span>}
          </span>
          <span className="shrink-0 text-sm tabular-nums text-brand-200">{clockTime(song.duration)}</span>
        </UnstyledButton>
        <IconAction label="삭제" ariaLabel={`${song.title} 삭제`} icon="trash" inverse touch onClick={() => { void remove(song) }} />
      </li>)}
    </ul>}
    {dialog}
    <Modal isOpen={failures.length > 0} onClose={library.clearFailures} title="등록하지 못한 파일" widthPx={440}
      footer={<div className="flex justify-end border-t border-slate-200 px-5 py-4"><Button type="button" onClick={library.clearFailures}>확인</Button></div>}>
      <ul className="flex flex-col gap-3 px-4 pb-5 text-sm text-slate-900">
        {failures.map(({ name, reason }, index) => <li key={index} className="flex flex-col gap-0.5"><span className="font-semibold [overflow-wrap:anywhere]">{name}</span><span>{reason}</span></li>)}
      </ul>
    </Modal>
    {scanning && <QrScreen onClose={() => setScanning(false)} onReceived={(file) => { setScanning(false); library.receive([file]) }} onPickFile={() => { setScanning(false); library.pick() }} />}
    {licenses && <Licenses onClose={() => setLicenses(false)} />}
  </div>
}
