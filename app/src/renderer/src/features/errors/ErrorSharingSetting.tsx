import { Switch } from '@thewrong/ui'
import { useState } from 'react'
import { InfoTip } from '@/components/InfoTip'
import { bridge } from '@/lib/bridge'
import { useErrorSharing } from './useErrorSharing'

export function ErrorSharingSetting() {
  const { available, consent } = useErrorSharing()
  const [failed, setFailed] = useState(false)
  if (!available) return null
  const change = (on: boolean) => {
    setFailed(false)
    void bridge().setErrorSharing(on).catch(() => setFailed(true))
  }
  return <section aria-label="오류 정보 보내기" className="space-y-2">
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-1.5"><h3 className="text-base font-semibold">오류 정보 보내기</h3><InfoTip label="오류 정보 보내기 설명" description="앱과 OS 버전, CPU 종류, 실행 환경, 오류의 종류·위치·시각과 하던 작업을 Sentry로 보냅니다. 그래픽카드 오류가 나면 그래픽카드 모델명, 메모리 크기, 드라이버 버전, 오류 번호도 보냅니다. 곡, 가사, 파일 이름과 경로는 보내지 않습니다." /></div>
      <Switch aria-label="오류 정보 보내기" checked={consent === 'on'} onCheckedChange={change} />
    </div>
    {failed && <p role="alert" className="text-sm text-rose-700">설정을 저장하지 못했습니다. 다시 시도해 주세요.</p>}
  </section>
}
