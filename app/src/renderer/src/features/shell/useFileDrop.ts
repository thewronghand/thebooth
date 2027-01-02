import type { DragEvent as ReactDragEvent } from 'react'
import { showNotice } from '@/components/notice'
import { isSourceFile } from '@/features/songs/songSetup'
import { useEventListener } from '@/hooks/useEventListener'
import { bridge } from '@/lib/bridge'
import { isBoothFileName } from '@/lib/projectFile'
import { MIGRATING, SETUP_FIRST } from './notices'
import type { FolderGateState } from './useFolderGate'
import type { ProjectOpening } from './useProjectOpening'

const BAD_PATH = '파일 경로를 확인할 수 없습니다.'
const preventFileNavigation = (event: DragEvent) => event.preventDefault()

export function useFileDrop(opening: ProjectOpening, gate: FolderGateState, accepts: boolean): (event: ReactDragEvent<HTMLElement>) => void {
  useEventListener(window, 'dragover', preventFileNavigation)
  useEventListener(window, 'drop', preventFileNavigation)

  return (event) => {
    event.preventDefault()
    if (opening.migrating()) { showNotice(MIGRATING); return }
    const folders = gate.now()
    if (folders === 'setup' || folders === 'models') { showNotice(SETUP_FIRST[folders]); return }
    if (!accepts || opening.busy) return
    const file = event.dataTransfer.files[0]
    const booth = file ? isBoothFileName(file.name) : false
    if (!file || (!booth && !isSourceFile(file.name))) {
      opening.showError('.booth 프로젝트 파일이나 지원하는 오디오·영상 파일을 놓아 주세요.')
      return
    }
    try {
      const path = bridge().pathForFile(file)
      if (!path) opening.showError(BAD_PATH)
      else if (folders === 'loading' && booth) opening.requestOpen(path)
      else if (folders === 'loading') opening.keepSource(path)
      else if (booth) void opening.openProject(path)
      else void opening.create(path)
    } catch { opening.showError(BAD_PATH) }
  }
}
