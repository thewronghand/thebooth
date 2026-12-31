import type { AppQuestion } from '@/features/questions/QuestionWindow'
import { bridge } from '@/lib/bridge'
import { useUsageSharing } from './useUsageSharing'

const QUESTION: AppQuestion = {
  id: 'usage-sharing', atLaunch: true, onMainScreen: true,
  title: '사용 통계를 보낼까요?', no: '보내지 않기', yes: '보내기',
  body: <ul className="list-disc space-y-2 break-keep pl-5">
    <li>몇 명이 쓰는지 알고 싶어요 🥺</li>
    <li>앱을 켠 시각, 앱 버전, 무작위로 만든 번호를 Sentry로 보내요</li>
    <li>오류 정보 보내기를 켜 두었다면, 오류에도 이 번호를 함께 보내요</li>
    <li>곡, 가수, 가사, 파일 정보는 보내지 않아요</li>
    <li>환경설정에서 언제든 끌 수 있어요</li>
  </ul>,
  answer: (on) => bridge().setUsageSharing(on)
}

export function useUsageQuestion(): AppQuestion | null {
  const { available, consent } = useUsageSharing()
  return available && consent === null ? QUESTION : null
}
