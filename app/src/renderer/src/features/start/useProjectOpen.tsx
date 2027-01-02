import { useCallback, useRef, useState } from 'react'
import { useChoice } from '@/components/useChoice'
import { SOURCE_EXTENSIONS } from '@/features/songs/songSetup'
import { useLatestRef } from '@/hooks/useLatestRef'
import { ApiError, errorMessage, type Api, type OpenProjectOptions } from '@/lib/api'
import { addRecentProject } from '@/lib/projectFile'
import { bridge } from '@/lib/bridge'
import { reportFailure } from '@shared/reportFailure'

type ConflictChoice = NonNullable<OpenProjectOptions['on_conflict']>

export function openConflict(error: unknown): { kind: 'workspace_dirty'; otherSource: boolean } | { kind: 'source_missing'; name: string } | { kind: 'video_deferred'; name: string } | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const body = error.body
  if (typeof body !== 'object' || body === null || !('code' in body)) return null
  if (body.code === 'workspace_dirty') return { kind: 'workspace_dirty', otherSource: 'other_source' in body && body.other_source === true }
  if (body.code === 'video_deferred') return { kind: 'video_deferred', name: 'name' in body && typeof body.name === 'string' ? body.name : '' }
  if (body.code === 'source_missing') {
    const source = 'source' in body ? body.source : null
    const name = typeof source === 'object' && source !== null && 'original_name' in source && typeof source.original_name === 'string' ? source.original_name : ''
    return { kind: 'source_missing', name }
  }
  return null
}

interface VideoHold { mustWait: () => boolean; hold: (name: string, path: string, options: OpenProjectOptions) => void }

export function useProjectOpen(api: Api | null, onOpened: (songId: string) => void, video: VideoHold) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const latestVideo = useLatestRef(video)
  const { choose: chooseConflict, dialog: conflictDialog } = useChoice<ConflictChoice>()
  const { choose: chooseRelink, dialog: relinkDialog } = useChoice<'pick'>()
  const open = useCallback(async (path: string, target: Api | null = api, chosen: OpenProjectOptions = {}): Promise<void> => {
    if (!target || busy.current) return
    busy.current = true; setPending(true); setError(null)
    const { defer_video: deferVideo, ...options } = chosen
    try {
      for (;;) {
        try {
          const result = await target.openProject(path, deferVideo !== false && latestVideo.current.mustWait() ? { ...options, defer_video: true } : options)
          void addRecentProject(path).catch((reason: unknown) => reportFailure('[project] 최근 항목 등록 실패', reason))
          onOpened(result.song.id)
          return
        } catch (reason) {
          const found = openConflict(reason)
          if (found?.kind === 'video_deferred') { latestVideo.current.hold(found.name, path, options); return }
          if (found?.kind === 'workspace_dirty' && !options.on_conflict) {
            const choice = await chooseConflict({
              title: '저장하지 않은 작업이 있어요',
              message: '이 프로젝트의 작업 공간에 저장하지 않은 변경이 있고, 파일 내용과 다릅니다. 어느 쪽으로 열까요?',
              note: found.otherSource ? '파일의 원곡이 작업 공간과 다릅니다. "파일 내용으로 열기"를 골라도 지금 작업 공간은 지우지 않고 따로 남겨 둡니다.' : undefined,
              options: [{ value: 'keep_workspace', label: '작업 공간 유지', primary: true }, { value: 'use_file', label: '파일 내용으로 열기' }]
            })
            if (!choice) return
            options.on_conflict = choice
            continue
          }
          if (found?.kind === 'source_missing' && !options.relink) {
            const picked = await chooseRelink({
              title: '원곡 파일 다시 연결',
              message: `원곡 파일${found.name ? `(${found.name})` : ''}을 찾을 수 없습니다. 옮긴 위치의 원곡 파일을 골라 다시 연결해 주세요.`,
              options: [{ value: 'pick', label: '원곡 파일 고르기', primary: true }]
            })
            if (!picked) return
            const source = await bridge().openFile({ title: '원곡 파일 다시 연결', filters: [{ name: '오디오·영상 파일', extensions: SOURCE_EXTENSIONS }] })
            if (!source) return
            options.relink = source
            continue
          }
          setError(errorMessage(reason, '프로젝트를 열지 못했습니다.'))
          return
        }
      }
    } catch (reason) {
      setError(errorMessage(reason, '프로젝트를 열지 못했습니다.'))
    } finally {
      busy.current = false; setPending(false)
    }
  }, [api, onOpened, chooseConflict, chooseRelink, latestVideo])
  return { open, pending, busy: () => busy.current, error, clearError: () => setError(null), dialogs: <>{conflictDialog}{relinkDialog}</> }
}
