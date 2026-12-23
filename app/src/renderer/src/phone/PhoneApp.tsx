import { useState } from 'react'
import { useConfirm } from '@/components/useConfirm'
import { LinkedTicketModal } from './LinkedTicketModal'
import type { StoredSong } from './native'
import { PhoneModal } from './PhoneModal'
import { QrScreen } from './QrScreen'
import { LEAVE_QUESTION } from './recording/dropQuestion'
import { phoneDesk } from './recording/phoneDesk'
import { SingScreen } from './SingScreen'
import { SongList } from './SongList'
import { useBackButton } from './useBackButton'
import { useLinkedTicket } from './useLinkedTicket'
import { useSongLibrary } from './useSongLibrary'

export function PhoneApp() {
  const [singing, setSinging] = useState<StoredSong | null>(null)
  const [qr, setQr] = useState<{ ticket: string | null } | null>(null)
  const library = useSongLibrary(() => void leaveSong())
  const ticket = qr?.ticket ?? null
  const { linked, clear } = useLinkedTicket(ticket)
  const { confirm, cancel, asking, dialog } = useConfirm(PhoneModal)
  useBackButton(asking, cancel)

  async function leaveSong(): Promise<boolean> {
    if (phoneDesk.anyUnsaved() !== null && !await confirm(LEAVE_QUESTION)) return false
    if (singing) phoneDesk.discard(singing.id)
    setSinging(null)
    return true
  }
  async function accept(next: string): Promise<void> {
    clear()
    if (await leaveSong()) setQr({ ticket: next })
  }

  return <>
    <div className="stage h-full text-white">
      {singing
        ? <SingScreen key={singing.path} song={singing} onBack={() => setSinging(null)} />
        : <SongList library={library} onOpen={setSinging} onScan={() => setQr({ ticket: null })} />}
      {qr && <QrScreen ticket={ticket} paused={linked !== null} onTicket={(next) => setQr({ ticket: next })} onClose={() => setQr(null)}
        onReceived={(file) => { setQr(null); library.receive([file]) }} onPickFile={() => { setQr(null); library.pick() }} />}
    </div>
    <LinkedTicketModal linked={linked} replacing={ticket !== null} onClose={clear} onAccept={(next) => void accept(next)} />
    {dialog}
  </>
}
