import type { RuntimeState, RuntimeVariant, TheboothApi } from '@shared/ipc'

export async function cancelAndRetryRuntime(
  api: Pick<TheboothApi, 'cancelRuntime' | 'retryRuntime'>,
  onRetryStarted: () => void
): Promise<void> {
  await api.cancelRuntime()
  const retry = api.retryRuntime()
  onRetryStarted()
  await retry
}

/** 환경 설정 실행 환경 셀렉트에 보이는 짧은 이름. */
export function variantName(variant: RuntimeVariant | 'development'): string {
  switch (variant) {
    case 'development': return '개발 환경'
    case 'default': return 'Apple Silicon (MPS)'
    case 'cu132': return 'NVIDIA GPU (CUDA 13.2)'
    case 'cpu': return 'CPU'
  }
}

export function variantLabel(variant: RuntimeVariant | 'development'): string {
  switch (variant) {
    case 'development': return '개발 환경을 사용하고 있습니다.'
    case 'default': return 'Apple Silicon을 사용합니다. MPS를 사용할 수 있으면 자동으로 선택합니다.'
    case 'cu132': return 'NVIDIA GPU (CUDA 13.2)를 사용하도록 설정합니다.'
    case 'cpu': return 'CPU를 사용하도록 설정했습니다.'
  }
}

export function runtimeDisplay(state: RuntimeState): { message: string; action: 'cancel' | 'retry' | null } {
  switch (state.status) {
    case 'checking': return { message: '실행 환경을 확인하고 있습니다.', action: 'cancel' }
    case 'syncing': return {
      message: state.stage === 'resetting' ? '기존 Python과 패키지를 정리하고 있습니다.'
        : state.stage === 'copying' ? '앱 파일을 준비하고 있습니다.' : 'Python과 패키지를 설치하고 있습니다.',
      action: 'cancel'
    }
    case 'ready': return { message: '실행 환경이 준비되었습니다.', action: null }
    case 'failed': return { message: state.message, action: 'retry' }
    case 'cancelled': return { message: '실행 환경 구성을 취소했습니다.', action: 'retry' }
  }
}

export function runtimeDownloadNotice(state: RuntimeState): string | null {
  if (state.status !== 'syncing') return null
  if (state.reason === 'update') return '앱이 바뀌어 실행 환경을 다시 맞추고 있습니다.'
  if (state.reason === 'rebuild') return '실행 환경을 다시 구성하고 있습니다.'
  return '처음 구성할 때는 수백 MB 이상을 받습니다. Windows NVIDIA 환경은 수 GB가 필요할 수 있습니다.'
}
