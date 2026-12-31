import { Switch } from '@thewrong/ui'
import { useState } from 'react'
import { InfoTip } from '@/components/InfoTip'
import { bridge } from '@/lib/bridge'
import { useUsageSharing } from './useUsageSharing'

export function UsageSharingSetting() {
  const { available, consent } = useUsageSharing()
  const [failed, setFailed] = useState(false)
  if (!available) return null
  const change = (on: boolean) => {
    setFailed(false)
    void bridge().setUsageSharing(on).catch(() => setFailed(true))
  }
  return <section aria-label="사용 통계 보내기" className="space-y-2">
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-1.5"><h3 className="text-base font-semibold">사용 통계 보내기</h3><InfoTip label="사용 통계 보내기 설명" description="앱을 켠 시각, 앱 버전, 무작위로 만든 번호를 Sentry로 보냅니다. 오류 정보 보내기를 켜 두었다면 오류에도 이 번호를 함께 보냅니다. 곡, 가수, 가사, 파일 정보는 보내지 않습니다. 끄면 번호를 지웁니다." /></div>
      <Switch aria-label="사용 통계 보내기" checked={consent === 'on'} onCheckedChange={change} />
    </div>
    {failed && <p role="alert" className="text-sm text-rose-700">설정을 저장하지 못했습니다. 다시 시도해 주세요.</p>}
  </section>
}
