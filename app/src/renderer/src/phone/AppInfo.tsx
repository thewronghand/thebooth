import { UnstyledButton } from '@thewrong/ui'
import { useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { reportFailure } from '@shared/reportFailure'
import { FeedbackModal } from './FeedbackModal'
import { Licenses } from './Licenses'
import { feedback } from './native'
import { PhonePage } from './PhonePage'

const ROW = 'flex min-h-14 w-full items-center justify-between gap-4 border-b border-white/10 px-4 py-3 text-left'

export function AppInfo({ onClose }: { onClose: () => void }) {
  const [version, setVersion] = useState('')
  const [asking, setAsking] = useState(false)
  const [licenses, setLicenses] = useState(false)
  useAbortableEffect((signal) => {
    feedback.system().then((system) => { if (!signal.aborted) setVersion(system.version) }, (reason: unknown) => reportFailure('[info] 앱 버전을 읽지 못했습니다.', reason))
  }, [])

  return <>
    <PhonePage label="앱 정보" onBack={onClose}>
      <ul>
        <li className={ROW}><span>버전</span><span className="tabular-nums text-brand-200">{version}</span></li>
        <li><UnstyledButton focusRing="inset" className={`${ROW} active:bg-white/10`} onClick={() => setAsking(true)}>의견 보내기</UnstyledButton></li>
        <li><UnstyledButton focusRing="inset" className={`${ROW} active:bg-white/10`} onClick={() => setLicenses(true)}>오픈소스 라이선스</UnstyledButton></li>
      </ul>
    </PhonePage>
    {licenses && <Licenses onClose={() => setLicenses(false)} />}
    <FeedbackModal open={asking} withErrors={false} onClose={() => setAsking(false)} />
  </>
}
