import { useCallback, useRef, useState } from 'react'
import { useChoice } from '@/components/useChoice'
import { SOURCE_EXTENSIONS } from '@/features/songs/songSetup'
import { ApiError, errorMessage, type Api, type OpenProjectOptions } from '@/lib/api'
import { addRecentProject } from '@/lib/projectFile'
import { bridge } from '@/lib/bridge'

type ConflictChoice = NonNullable<OpenProjectOptions['on_conflict']>

/** /projects/open 409 응답 본문을 읽는다. */
export function openConflict(error: unknown): { kind: 'workspace_dirty'; otherSource: boolean } | { kind: 'source_missing'; name: string } | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const body = error.body
  if (typeof body !== 'object' || body === null || !('code' in body)) return null
  if (body.code === 'workspace_dirty') return { kind: 'workspace_dirty', otherSource: 'other_source' in body && body.other_source === true }
  if (body.code === 'source_missing') {
    const source = 'source' in body ? body.source : null
    const name = typeof source === 'object' && source !== null && 'original_name' in source && typeof source.original_name === 'string' ? source.original_name : ''
    return { kind: 'source_missing', name }
  }
  return null
}

/**
 * .booth 열기 흐름. 저장 안 한 작업 공간 충돌이면 앱 안 확인 창으로 고르게 하고,
 * 원곡을 찾지 못하면 다시 연결할 파일을 고르게 한 뒤 다시 요청한다. 성공하면 onOpened(곡 id)와 Dock·점프 목록 등록.
 */
export function useProjectOpen(api: Api | null, onOpened: (songId: string) => void) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const { choose: chooseConflict, dialog: conflictDialog } = useChoice<ConflictChoice>()
  const { choose: chooseRelink, dialog: relinkDialog } = useChoice<'pick'>()
  const open = useCallback(async (path: string, target: Api | null = api): Promise<void> => {
    if (!target || busy.current) return
    busy.current = true; setPending(true); setError(null)
    const options: OpenProjectOptions = {}
    try {
      for (;;) {
        try {
          const result = await target.openProject(path, options)
          void addRecentProject(path).catch((reason: unknown) => console.error('[project] 최근 항목 등록 실패', reason))
          onOpened(result.song.id)
          return
        } catch (reason) {
          const found = openConflict(reason)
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
          // 다시 연결한 파일이 프로젝트의 원곡과 다르면 사이드카가 400과 안내 문구를 돌려준다.
          setError(errorMessage(reason, '프로젝트를 열지 못했습니다.'))
          return
        }
      }
    } catch (reason) {
      setError(errorMessage(reason, '프로젝트를 열지 못했습니다.'))
    } finally {
      busy.current = false; setPending(false)
    }
  }, [api, onOpened, chooseConflict, chooseRelink])
  return { open, pending, busy: () => busy.current, error, clearError: () => setError(null), dialogs: <>{conflictDialog}{relinkDialog}</> }
}
