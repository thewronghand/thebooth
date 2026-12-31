import type { GpuFailure } from '@/lib/api'

export const GPU_FAILED = '그래픽카드 오류로 처리하지 못했어요'
const UNKNOWN = '확인하지 못함'

export const GPU_CAUSES: Record<GpuFailure['cause'], { cause: string; fix: string }> = {
  unsupported: {
    cause: '이 그래픽카드는 지금 쓰는 GPU 처리 방식을 지원하지 않아요.',
    fix: 'CPU로 전환하면 계속 쓸 수 있어요. 처리 시간은 더 길어져요.'
  },
  memory: {
    cause: '그래픽카드 메모리가 모자라요.',
    fix: '그래픽카드를 쓰는 다른 프로그램을 닫고 다시 해 보세요. 그래도 안 되면 CPU로 전환해 주세요.'
  },
  other: {
    cause: '그래픽카드에서 계산하던 중 오류가 났어요.',
    fix: '다시 해 보고, 같은 오류가 반복되면 CPU로 전환해 주세요.'
  }
}

export function gpuDetails({ name, memory_bytes: memory, driver, code }: GpuFailure): { label: string; value: string }[] {
  return [
    { label: '그래픽카드', value: name ?? UNKNOWN },
    { label: '메모리', value: memory === null ? UNKNOWN : `${Number((memory / 2 ** 30).toFixed(1))}GB` },
    { label: '드라이버', value: driver ?? UNKNOWN },
    { label: '오류 번호', value: code === null ? UNKNOWN : String(code) }
  ]
}
