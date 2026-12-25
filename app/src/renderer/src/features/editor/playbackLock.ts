import type { useMixer } from './useMixer'

type MixerState = Pick<ReturnType<typeof useMixer>['mixer'], 'load' | 'reduction' | 'errors'>

export function playbackLock({ load, reduction, errors }: MixerState): string | null {
  if (load === 'idle') return '먼저 만들기를 마쳐 주세요.'
  if (load === 'error') return '믹서를 준비하지 못했습니다.'
  if (load !== 'ready') return '믹서를 준비하는 중입니다.'
  return reduction === null ? errors.peak ?? '내보내기 음량을 계산하는 중입니다.' : null
}
