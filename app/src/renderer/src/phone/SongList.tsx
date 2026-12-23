import { Button, UnstyledButton } from '@thewrong/ui'
import { useRef, useState } from 'react'
import { AppIcon } from '@/components/AppIcon'
import { Spinner } from '@/components/Spinner'
import { IconAction } from '@/features/songs/IconAction'
import { clockTime } from './clockTime'
import { Licenses } from './Licenses'
import type { StoredSong } from './native'
import { PhoneModal } from './PhoneModal'
import { ThemeToggle } from './ThemeToggle'
import { useBackButton } from './useBackButton'
import type { useSongLibrary } from './useSongLibrary'

interface Props { library: ReturnType<typeof useSongLibrary>; onOpen: (song: StoredSong) => void; onScan: () => void }

export function SongList({ library, onOpen, onScan }: Props) {
  const { list, progress, failures, error } = library
  const [removing, setRemoving] = useState<StoredSong | null>(null)
  const keep = useRef<HTMLButtonElement>(null)
  const [licenses, setLicenses] = useState(false)
  const cancel = () => setRemoving(null)
  useBackButton(removing !== null, cancel)
  useBackButton(failures.length > 0, library.clearFailures)

  function remove(): void {
    if (removing) library.remove(removing.id)
    setRemoving(null)
  }

  return <div className="flex h-full flex-col pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
    <header className="flex shrink-0 items-center gap-2 px-4 py-2">
      <AppIcon className="size-8" />
      <h1 className="min-w-0 flex-1 truncate text-lg font-bold">thebooth</h1>
      <div className="flex shrink-0">
        <ThemeToggle />
        <IconAction label="오픈소스 라이선스" icon="info" inverse touch onClick={() => setLicenses(true)} />
        <IconAction label="QR로 받기" icon="qr" inverse touch disabled={progress !== null} onClick={onScan} />
        <IconAction label="연습 파일 등록" icon="plus" inverse primary touch disabled={progress !== null} onClick={library.pick} />
      </div>
    </header>
    {progress && <p role="status" className="flex shrink-0 items-center gap-2 px-4 py-2 text-sm"><Spinner className="[--color-primary-fg:white]" />{progress}</p>}
    {error && <p role="alert" className="shrink-0 px-4 py-2 text-sm text-rose-300">{error}</p>}
    {list?.length === 0 && !progress && <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <p className="text-brand-200">등록한 곡이 없습니다.</p>
      <Button type="button" size="large" onClick={library.pick}>연습 파일 등록</Button>
    </div>}
    {list !== null && list.length > 0 && <ul className="ui-scrollbar min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
      {list.map((song) => <li key={song.id} className="flex items-center gap-1 border-b border-white/10 pr-2">
        <UnstyledButton focusRing="inset" className="flex min-h-16 min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left active:bg-white/10" onClick={() => onOpen(song)}>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-semibold">{song.title}</span>
            {song.artist && <span className="truncate text-sm text-brand-200">{song.artist}</span>}
          </span>
          <span className="shrink-0 text-sm tabular-nums text-brand-200">{clockTime(song.duration)}</span>
        </UnstyledButton>
        <IconAction label="삭제" ariaLabel={`${song.title} 삭제`} icon="trash" inverse touch onClick={() => setRemoving(song)} />
      </li>)}
    </ul>}
    <PhoneModal isOpen={removing !== null} onClose={cancel} title="곡 삭제" initialFocus={keep} describedBy="remove-song"
      footer={<div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4"><Button ref={keep} type="button" variant="secondary" appearance="outlined" onClick={cancel}>취소</Button><Button type="button" variant="danger" onClick={remove}>삭제</Button></div>}>
      <p id="remove-song" className="px-5 pb-5 text-sm">{removing && `'${removing.title}'을(를) 이 폰에서 지웁니다. 다시 부르려면 연습 파일을 다시 등록해야 합니다.`}</p>
    </PhoneModal>
    <PhoneModal isOpen={failures.length > 0} onClose={library.clearFailures} title="등록하지 못한 파일"
      footer={<div className="flex justify-end border-t border-slate-200 px-5 py-4"><Button type="button" onClick={library.clearFailures}>확인</Button></div>}>
      <ul className="flex flex-col gap-3 px-4 pb-5 text-sm text-slate-900">
        {failures.map(({ name, reason }, index) => <li key={index} className="flex flex-col gap-0.5"><span className="font-semibold [overflow-wrap:anywhere]">{name}</span><span>{reason}</span></li>)}
      </ul>
    </PhoneModal>
    {licenses && <Licenses onClose={() => setLicenses(false)} />}
  </div>
}
