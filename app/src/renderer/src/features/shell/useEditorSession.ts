import { useCallback, useRef, useState } from 'react'
import { createLeaveGuards, type LeaveGuard, type RegisterLeaveGuard } from '@/features/editor/leaveGuards'
import type { ProjectHandle, ProjectStatus, RegisterProject } from '@/features/editor/projectSave'
import { useLatestRef } from '@/hooks/useLatestRef'

function sameStatus(a: ProjectStatus | null, b: ProjectStatus | null): boolean {
  return a === b || (a !== null && b !== null && a.path === b.path && a.title === b.title && a.dirty === b.dirty)
}

export function useEditorSession(onReleased: () => void) {
  const [songId, setSongId] = useState<string | null>(null)
  const latestId = useRef<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const [status, setStatus] = useState<ProjectStatus | null>(null)
  const [leaveGuards] = useState(createLeaveGuards)
  const project = useRef<ProjectHandle | null>(null)
  const releasing = useRef<{ guards: LeaveGuard[]; project: ProjectHandle | null } | null>(null)
  const released = useLatestRef(onReleased)

  function show(id: string | null): void {
    releasing.current = { guards: leaveGuards.registered(), project: project.current }
    latestId.current = id; setSongId(id)
  }
  function open(id: string): void {
    show(id); setStatus(null); setNonce((value) => value + 1)
  }
  function isReleased(): boolean {
    const pending = releasing.current
    if (pending && ((pending.project !== null && project.current === pending.project) || leaveGuards.registered().some((guard) => pending.guards.includes(guard)))) return false
    releasing.current = null
    return true
  }
  const changeStatus = useCallback((next: ProjectStatus | null) => {
    setStatus((current) => sameStatus(current, next) ? current : next)
  }, [])
  const registerProject = useCallback<RegisterProject>((handle) => {
    project.current = handle
    return () => {
      if (project.current === handle) project.current = null
      if (releasing.current) released.current()
    }
  }, [released])
  const registerLeaveGuard = useCallback<RegisterLeaveGuard>((guard) => {
    const registration = leaveGuards.register(guard)
    return Object.assign(() => {
      registration()
      if (releasing.current) released.current()
    }, { changed: registration.changed })
  }, [leaveGuards, released])

  return {
    songId, status: songId ? status : null, editorKey: `${songId}:${nonce}`, leaveGuards,
    open, close: () => show(null), isReleased, currentId: () => latestId.current, project: () => project.current,
    changeStatus, registerProject, registerLeaveGuard
  }
}
export type EditorSession = ReturnType<typeof useEditorSession>
