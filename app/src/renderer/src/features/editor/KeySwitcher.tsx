import { Button, Select, Tooltip } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useState } from 'react'
import { ModalBoundary } from '@/features/errors/ModalBoundary'
import { KeyModal } from './KeyModal'
import { keyOptions, MAKE_KEY, playableKeys } from './keyLogic'
import type { useMixer } from './useMixer'

interface Props { mixer: ReturnType<typeof useMixer>['mixer']; atEnd: boolean; open: boolean; onOpenChange: (open: boolean) => void }

export function KeySwitcher({ mixer, atEnd, open, onOpenChange }: Props) {
  const [session, setSession] = useState(0)
  const ready = mixer.load === 'ready'
  const locked = !ready || mixer.keyLoading !== null || mixer.preview !== 'idle' || mixer.guideLoading
  function openModal(): void {
    setSession((value) => value + 1)
    onOpenChange(true)
  }
  function choose(value: string): void {
    if (value !== MAKE_KEY) { mixer.chooseReadyKey(Number(value)); return }
    openModal()
  }
  function close(): void {
    if (mixer.preview !== 'idle') mixer.stopPreview()
    onOpenChange(false)
  }
  return <div className="flex items-center gap-1">
    <Select id="play-key" aria-label="재생 키" variant="box" selectSize="mini" containerProps={{ className: 'w-28' }} value={String(mixer.playKey)} disabled={locked} options={keyOptions(playableKeys(mixer))} onChange={choose} />
    <Tooltip content="만든 키로 바꾸거나 새 키를 만들어요. 재생하는 키가 내보내기 첫 번째 키가 돼요."><span className="inline-flex"><Button type="button" size="mini" variant="secondary" appearance="outlined" leadingIcon={<Icon name="arrow-up-down" size={14} aria-hidden="true" />} disabled={!ready} onClick={openModal}>키 전환</Button></span></Tooltip>
    <ModalBoundary open={open} onClose={close}><KeyModal key={session} isOpen={open} mixer={mixer} atEnd={atEnd} onClose={close} /></ModalBoundary>
  </div>
}
