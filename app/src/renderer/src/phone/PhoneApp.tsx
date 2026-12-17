import { useState } from 'react'
import { LinkedTicketModal } from './LinkedTicketModal'
import type { StoredSong } from './native'
import { QrScreen } from './QrScreen'
import { SingScreen } from './SingScreen'
import { SongList } from './SongList'
import { useLinkedTicket } from './useLinkedTicket'
import { useSongLibrary } from './useSongLibrary'

export function PhoneApp() {
  const [singing, setSinging] = useState<StoredSong | null>(null)
  const [qr, setQr] = useState<{ ticket: string | null } | null>(null)
  const library = useSongLibrary(() => setSinging(null))
  const ticket = qr?.ticket ?? null
  const { linked, clear } = useLinkedTicket(ticket)
  return <>
    {singing
      ? <SingScreen key={singing.path} song={singing} onBack={() => setSinging(null)} />
      : <SongList library={library} onOpen={setSinging} onScan={() => setQr({ ticket: null })} />}
    {qr && <QrScreen ticket={ticket} paused={linked !== null} onTicket={(next) => setQr({ ticket: next })} onClose={() => setQr(null)}
      onReceived={(file) => { setQr(null); library.receive([file]) }} onPickFile={() => { setQr(null); library.pick() }} />}
    <LinkedTicketModal linked={linked} replacing={ticket !== null} onClose={clear} onAccept={(next) => { clear(); setSinging(null); setQr({ ticket: next }) }} />
  </>
}
