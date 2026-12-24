import { Button } from '@thewrong/ui'
import { useState, type ReactNode } from 'react'
import { ErrorBoundary } from '@/features/errors/ErrorBoundary'
import { useCopyErrorInfo } from '@/features/errors/useCopyErrorInfo'
import { FeedbackModal } from './FeedbackModal'
import { copyPhoneErrors } from './phoneErrors'

export function PhoneCrash() {
  const { label, copy } = useCopyErrorInfo(copyPhoneErrors)
  const [asking, setAsking] = useState(false)
  return <>
    <main role="alert" className="stage flex h-full flex-col items-center justify-center gap-6 p-6 text-center text-white">
      <div className="flex flex-col gap-2">
        <h1 className="text-lg font-semibold">화면에 문제가 생겼습니다</h1>
        <p className="text-sm break-keep text-brand-200">다시 열면 곡 목록으로 돌아갑니다. 내보내지 않은 녹음은 사라집니다.</p>
      </div>
      <div className="flex w-full max-w-xs flex-col gap-3">
        <Button type="button" size="large" onClick={() => location.reload()}>다시 열기</Button>
        <Button type="button" size="large" variant="secondary" onClick={copy}>{label}</Button>
        <Button type="button" size="large" variant="secondary" onClick={() => setAsking(true)}>의견 보내기</Button>
      </div>
    </main>
    <FeedbackModal open={asking} withErrors onClose={() => setAsking(false)} />
  </>
}

export function PhoneCrashBoundary({ children }: { children: ReactNode }) {
  return <ErrorBoundary fallback={() => <PhoneCrash />}>{children}</ErrorBoundary>
}
