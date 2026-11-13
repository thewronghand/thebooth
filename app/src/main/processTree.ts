import { spawn } from 'node:child_process'
import { treeKillCommand } from './sidecarUtils'

export async function killTree(pid: number): Promise<void> {
  const command = treeKillCommand(process.platform, pid)
  if (command.kind === 'process-group') {
    try {
      process.kill(command.pid, command.signal)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
    }
    return
  }
  const killer = spawn(command.command, command.args, { stdio: 'ignore', windowsHide: true })
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      killer.kill()
      reject(new Error('프로세스 트리 종료 시간이 초과되었습니다.'))
    }, 3_000)
    killer.once('error', (error) => { clearTimeout(timer); reject(error) })
    killer.once('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error('프로세스 트리 종료에 실패했습니다.'))
    })
  })
}
