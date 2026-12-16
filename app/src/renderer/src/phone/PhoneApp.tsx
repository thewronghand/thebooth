import { useState } from 'react'
import type { StoredSong } from './native'
import { SingScreen } from './SingScreen'
import { SongList } from './SongList'
import { useSongLibrary } from './useSongLibrary'

export function PhoneApp() {
  const [singing, setSinging] = useState<StoredSong | null>(null)
  const library = useSongLibrary(() => setSinging(null))
  return singing
    ? <SingScreen key={singing.path} song={singing} onBack={() => setSinging(null)} />
    : <SongList library={library} onOpen={setSinging} />
}
