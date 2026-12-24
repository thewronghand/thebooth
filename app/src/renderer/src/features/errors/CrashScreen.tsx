import { Button } from '@thewrong/ui'
import { Component, type ReactNode } from 'react'
import { bridge } from '@/lib/bridge'
import { useCopyErrorInfo } from './useCopyErrorInfo'

export function CrashScreen() {
  const { label, copy } = useCopyErrorInfo()
  return <main role="alert" className="flex h-screen flex-col items-center justify-center gap-6 p-8 text-center">
    <div className="space-y-2">
      <h1 className="text-lg font-semibold">화면에 문제가 생겼습니다</h1>
      <p className="text-sm text-slate-600">다시 열면 시작 화면으로 돌아갑니다. 저장하지 않은 변경은 사라질 수 있습니다.</p>
    </div>
    <div className="flex flex-wrap justify-center gap-2">
      <Button type="button" variant="secondary" appearance="outlined" onClick={copy}>{label}</Button>
      <Button type="button" onClick={() => void bridge().reloadWindow()}>다시 열기</Button>
    </div>
  </main>
}

export class CrashBoundary extends Component<{ children: ReactNode }, { crashed: boolean }> {
  state = { crashed: false }

  static getDerivedStateFromError(): { crashed: boolean } { return { crashed: true } }

  render(): ReactNode { return this.state.crashed ? <CrashScreen /> : this.props.children }
}
