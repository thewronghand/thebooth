import { Button } from '@thewrong/ui'
import { InfoTip } from '@/components/InfoTip'
import { bridge } from '@/lib/bridge'

export function FeedbackSetting() {
  return <section aria-label="의견 보내기" className="flex items-center gap-3">
    <div className="flex items-center gap-1.5"><h3 className="text-base font-semibold">의견 보내기</h3><InfoTip label="의견 보내기 설명" description="브라우저에서 구글 폼을 엽니다. 폼을 열 때 앱과 OS 버전, CPU 종류, 실행 환경이 구글로 전달되어 미리 채워집니다." /></div>
    <Button type="button" size="small" variant="secondary" appearance="outlined" onClick={() => void bridge().openFeedback(false)}>폼 열기</Button>
  </section>
}
