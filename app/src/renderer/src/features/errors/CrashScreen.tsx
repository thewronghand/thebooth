import { Button, Tooltip } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { bridge } from '@/lib/bridge'
import { syncWindowLayout } from '@/lib/projectFile'
import { ErrorBoundary } from './ErrorBoundary'
import { useCopyErrorInfo } from './useCopyErrorInfo'

export function CrashScreen() {
  const { label, copy } = useCopyErrorInfo()
  return <main role="alert" className="flex h-(--view-height) flex-col items-center justify-center gap-6 p-8 text-center">
    <div className="space-y-2">
      <h1 className="text-lg font-semibold">화면에 문제가 생겼습니다</h1>
      <p className="text-sm text-slate-600">다시 열면 시작 화면으로 돌아갑니다. 저장하지 않은 변경은 사라질 수 있습니다.</p>
    </div>
    <div className="flex flex-wrap justify-center gap-2">
      <Button type="button" variant="secondary" appearance="outlined" onClick={copy}>{label}</Button>
      <Tooltip content="브라우저에서 구글 폼을 엽니다. 폼을 열 때 앱과 OS 버전, CPU 종류, 실행 환경, 오류 정보가 구글로 전달되어 미리 채워집니다."><Button type="button" variant="secondary" appearance="outlined" onClick={() => void bridge().openFeedback(true)}>의견 보내기</Button></Tooltip>
      <Button type="button" onClick={() => void bridge().reloadWindow()}>다시 열기</Button>
    </div>
  </main>
}

function screenLost(): void {
  void bridge().screenLost().catch(() => {})
  void syncWindowLayout('setup').catch(() => {})
}

export function CrashBoundary({ children }: { children: ReactNode }) {
  return <ErrorBoundary fallback={() => <CrashScreen />} onCrash={screenLost}>{children}</ErrorBoundary>
}
