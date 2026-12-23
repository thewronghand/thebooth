import { Button, Collapsible } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useState, type ReactNode } from 'react'
import type { WriteHelp } from '@/lib/folderCheck'

export function WriteHelpView({ help, children }: { help: WriteHelp; children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <div role="alert" className="space-y-2 rounded-xl bg-rose-50 p-4 text-sm text-rose-800">
    <p>{help.message}</p>
    {help.executables.length > 0 && <div>
      <Button type="button" appearance="link" color="inherit" aria-expanded={open} leadingIcon={<Icon name="chevron-right" size={16} aria-hidden="true" className={`transition-transform ${open ? 'rotate-90' : ''}`} />} onClick={() => setOpen(!open)}>허용할 실행 파일 보기</Button>
      <Collapsible open={open} unmountWhenClosed>
        <p className="mt-2">Windows 보안 → 바이러스 및 위협 방지 → 랜섬웨어 방지 관리 → 제어된 폴더 액세스를 통해 앱 허용에서 아래 두 파일을 모두 추가해 주세요.</p>
        <ul aria-label="허용할 실행 파일" className="mt-1 list-disc space-y-1 pl-5 break-all">
          {help.executables.map((item) => <li key={item}>{item}</li>)}
        </ul>
        <p className="mt-1 text-xs">실행 환경을 다시 구성해 파이썬 버전이 바뀌면 python.exe를 다시 허용해야 할 수 있어요.</p>
        {help.logPath && <p className="mt-1 text-xs break-all">기록 파일 위치: {help.logPath}</p>}
      </Collapsible>
    </div>}
    {children}
  </div>
}
