import { useRef, useState } from 'react'
import type { FolderGate } from '@/features/start/StartScreen'
import { useLatestRef } from '@/hooks/useLatestRef'
import type { EditorSession } from './useEditorSession'
import type { EngineApi } from './useEngineApi'

function folderGateOf(ready: boolean, editorOpen: boolean, showSongs: boolean, reported: FolderGate): FolderGate {
  return !ready || editorOpen ? false : showSongs ? reported : 'loading'
}

export function useFolderGate(engine: EngineApi, session: EditorSession, showSongs: boolean) {
  const [reported, setReported] = useState<FolderGate>('loading')
  const [decided, setDecided] = useState(false)
  const latestReported = useRef<FolderGate>('loading')
  const latestShowSongs = useLatestRef(showSongs)

  function now(): FolderGate {
    return folderGateOf(engine.now() !== null, session.currentId() !== null, latestShowSongs.current, latestReported.current)
  }
  function report(gate: FolderGate): { setupStarted: boolean } {
    const previous = now()
    latestReported.current = gate; setReported(gate)
    if (gate === false) setDecided(true)
    return { setupStarted: previous === 'loading' && now() === 'setup' }
  }
  return {
    shown: folderGateOf(engine.api !== null, session.songId !== null, showSongs, reported),
    decided, now, report, songsShown: () => latestShowSongs.current
  }
}
export type FolderGateState = ReturnType<typeof useFolderGate>
