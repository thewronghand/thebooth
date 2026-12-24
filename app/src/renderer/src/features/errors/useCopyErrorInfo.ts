import { useState } from 'react'
import { bridge } from '@/lib/bridge'

type CopyState = 'idle' | 'copied' | 'failed'

const LABELS: Record<CopyState, string> = { idle: '오류 정보 복사', copied: '오류 정보를 복사했습니다', failed: '오류 정보를 복사하지 못했습니다' }

export function useCopyErrorInfo(copyInfo: () => Promise<void> = () => bridge().copyErrorInfo()): { label: string; copied: boolean; copy: () => void } {
  const [state, setState] = useState<CopyState>('idle')
  return {
    label: LABELS[state],
    copied: state === 'copied',
    copy: () => { void copyInfo().then(() => setState('copied'), () => setState('failed')) }
  }
}
