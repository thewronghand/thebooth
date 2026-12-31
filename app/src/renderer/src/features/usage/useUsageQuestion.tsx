import type { AppQuestion } from '@/features/questions/QuestionWindow'
import { bridge } from '@/lib/bridge'
import { useUsageSharing } from './useUsageSharing'

const QUESTION: AppQuestion = {
  id: 'usage-sharing', atLaunch: true, onMainScreen: true,
  title: '사용 통계를 보낼까요?', no: '보내지 않기', yes: '보내기',
  body: <>
    <div className="space-y-2 break-keep">
      <p>버전별 사용 현황과 오류의 영향 범위를 파악하기 위해 익명 통계를 수집합니다.</p>
      <p>(그리고 몇 명이 쓰는지 알고 싶어요 🥺<br />누군가 제가 만든 앱을 쓰고 있다는 사실만으로도 큰 힘이 돼요! 💪)</p>
    </div>
    <ul className="list-disc space-y-2 break-keep pl-5">
      <li>앱을 켠 시각, 앱 버전, 무작위로 만든 번호를 Sentry로 보내요</li>
      <li>오류 정보 보내기를 켜 두었다면, 오류에도 이 번호를 함께 보내요</li>
      <li>곡, 가수, 가사, 파일 정보는 보내지 않아요</li>
      <li>환경설정에서 언제든 끌 수 있어요</li>
    </ul>
  </>,
  answer: (on) => bridge().setUsageSharing(on)
}

export function useUsageQuestion(): AppQuestion | null {
  const { available, consent } = useUsageSharing()
  return available && consent === null ? QUESTION : null
}
