import type { OnboardingModel } from './onboardingMemory'

export const ONBOARDING_COPY: Readonly<Record<OnboardingModel, { title: string; description: string; subject: string }>> = {
  ffmpeg: { title: '영상 처리', description: '영상을 읽고 만들어요', subject: '영상 처리 도구' },
  htdemucs: { title: '보컬 분리', description: '노래에서 목소리를 빼요', subject: '보컬 분리 모델' },
  'whisper-large-v3': { title: '가사 맞추기', description: '가사를 노래에 맞춰요', subject: '가사 맞추기 모델' }
}
