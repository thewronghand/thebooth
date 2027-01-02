import { reportFailure } from '@shared/reportFailure'
import { showNotice } from '@/components/notice'
import { useProjectCommands } from '@/hooks/useProjectCommands'
import { cancelClose, closeWindow, proceedClose } from '@/lib/projectFile'
import { ENGINE_NOT_READY, MIGRATING, RUNTIME_PENDING_NEW, SETUP_FIRST } from './notices'
import type { EditorSession } from './useEditorSession'
import type { EngineApi } from './useEngineApi'
import type { FolderGateState } from './useFolderGate'
import type { LeaveFlow } from './useLeaveFlow'
import type { ProjectOpening } from './useProjectOpening'

interface MenuCommandsOptions {
  engine: EngineApi
  session: EditorSession
  gate: FolderGateState
  leave: LeaveFlow
  opening: ProjectOpening
}

export function useMenuCommands({ engine, session, gate, leave, opening }: MenuCommandsOptions): void {
  function startNew(): void {
    const folders = gate.now()
    if (folders === 'setup' || folders === 'models') { showNotice(SETUP_FIRST[folders]); return }
    if (folders === 'loading') { if (engine.api && !gate.songsShown()) showNotice(RUNTIME_PENDING_NEW); return }
    if (!engine.api) opening.showError(ENGINE_NOT_READY)
    else if (!opening.busy) void leave.leaveThen(() => opening.create())
  }
  async function answerClose(): Promise<void> {
    const outcome = await leave.leaveThen(proceedClose, 'close')
    if (outcome === 'cancelled') await cancelClose()
    else if (outcome === 'blocked') leave.holdClose()
  }

  useProjectCommands((command) => {
    if (opening.migrating() && (command.type === 'new' || command.type === 'close')) { showNotice(MIGRATING); return }
    switch (command.type) {
      case 'new': startNew(); break
      case 'open': void opening.openDialog(); break
      case 'open-path': opening.requestOpen(command.path); break
      case 'close': if (session.songId) opening.leaveEditor(); else void closeWindow().catch((reason: unknown) => reportFailure('[project] 창 닫기 실패', reason)); break
      case 'close-request': void answerClose().catch((reason: unknown) => reportFailure('[project] 닫기 처리 실패', reason)); break
      case 'save': void leave.saveProject(false); break
      case 'save-as': void leave.saveProject(true); break
    }
  })
}
