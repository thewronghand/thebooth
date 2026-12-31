import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { RuntimePanel } from '@/features/prepare/RuntimePanel'
import { cancelAndRetryRuntime } from '@/features/prepare/runtimeDisplay'
import type { RuntimeState } from '@shared/ipc'
import { screenText } from './fixtures'

vi.mock('@thewrong/ui', async (importOriginal) => ({
  ...await importOriginal<typeof import('@thewrong/ui')>(),
  Tooltip: ({ content, children }: { content: ReactNode; children: ReactNode }) => <><p data-tooltip="" hidden>{content}</p>{children}</>
}))

describe('실행 환경 정지 안내', () => {
  const installing: RuntimeState = { status: 'syncing', stage: 'installing', startedAt: 1, variant: 'default', reason: 'initial', logs: [] }

  it('정지 가능성이 있을 때만 안내, 캐시 설명과 재시도 버튼을 표시한다', () => {
    const stalled = renderToStaticMarkup(<RuntimePanel state={{ ...installing, stalled: true }} />)
    expect(stalled).toContain('몇 분째 진행 신호가 없습니다')
    expect(stalled).toContain('설치가 멈췄을 수 있습니다')
    expect(stalled).toContain('네트워크 상태를 확인')
    expect(stalled).toContain('받기를 마친 패키지는 캐시에 남아')
    expect(stalled).toContain('취소 후 다시 시도</button>')
    expect(stalled).toContain('aria-label="취소"')
    const active = renderToStaticMarkup(<RuntimePanel state={installing} />)
    expect(active).not.toContain('몇 분째 진행 신호가 없습니다')
    expect(active).not.toContain('취소 후 다시 시도')
    const copying = renderToStaticMarkup(<RuntimePanel state={{ ...installing, stage: 'copying', stalled: true }} />)
    expect(copying).not.toContain('취소 후 다시 시도')
  })

  it('구성 안내는 제목 옆 인포 툴팁에만 두고, 화면에는 진행 상태와 짧은 환경 이름을 남긴다', () => {
    const icon = /<span\b[^>]*role="img"[^>]*>/
    const html = renderToStaticMarkup(<RuntimePanel state={installing} />)
    expect(html).toMatch(icon)
    expect(html.match(/<p data-tooltip="" hidden="">(.*?)<\/p>/)?.[1].replace(/<[^>]+>/g, '')).toBe('처음 구성할 때는 수백 MB 이상을 받습니다. Windows NVIDIA 환경은 수 GB가 필요할 수 있습니다.')
    expect(screenText(html)).not.toContain('수백 MB')
    expect(html).toContain('>Python과 패키지를 설치하고 있습니다.</p>')
    expect(html).toContain('>Apple Silicon (MPS)</p>')
    expect(renderToStaticMarkup(<RuntimePanel state={{ status: 'checking', startedAt: 1 }} />)).not.toMatch(icon)
    const ready = renderToStaticMarkup(<RuntimePanel state={{ status: 'ready', variant: 'cpu' }} />)
    expect(ready).not.toMatch(icon)
    expect(ready).toContain('>CPU</p>')
  })

  it('지원하지 않는 그래픽카드면 환경 이름 아래에 CPU용으로 준비하는 이유를 보인다', () => {
    const reason = 'NVIDIA GeForce GTX 770 그래픽카드는 GPU 처리를 지원하지 않아 CPU용으로 준비합니다.'
    const cpuReason = { cause: 'unsupported', card: 'NVIDIA GeForce GTX 770' } as const
    const states: RuntimeState[] = [{ ...installing, variant: 'cpu', cpuReason }, { ...installing, stage: 'resetting', variant: 'cpu', cpuReason }]
    for (const state of states) expect(screenText(renderToStaticMarkup(<RuntimePanel state={state} />))).toMatch(new RegExp(`CPU\\s*${reason}`))
    expect(renderToStaticMarkup(<RuntimePanel state={{ ...installing, variant: 'cpu' }} />)).not.toContain('지원하지 않아')
  })

  it('드라이버가 오래됐으면 같은 자리에 드라이버 안내 하나만 보인다', () => {
    const cpuReason = { cause: 'old-driver', card: 'NVIDIA GeForce GTX 1060' } as const
    const shown = screenText(renderToStaticMarkup(<RuntimePanel state={{ ...installing, variant: 'cpu', cpuReason }} />))
    expect(shown).toContain('NVIDIA GeForce GTX 1060 그래픽카드의 드라이버가 오래돼 CPU용으로 준비합니다. 드라이버를 업데이트하고 앱을 다시 켜면 GPU용으로 바꿉니다.')
    expect(shown).not.toContain('지원하지 않아')
  })

  it('취소 완료를 기다려 한 번 재시도하고, 취소가 실패하면 재시도하지 않는다', async () => {
    let finishCancel: () => void = () => {}
    let finishRetry: () => void = () => {}
    const cancelRuntime = vi.fn(() => new Promise<void>((resolve) => { finishCancel = resolve }))
    const retryRuntime = vi.fn(() => new Promise<void>((resolve) => { finishRetry = resolve }))
    const onRetryStarted = vi.fn()
    const action = cancelAndRetryRuntime({ cancelRuntime, retryRuntime }, onRetryStarted)
    expect(cancelRuntime).toHaveBeenCalledOnce()
    expect(retryRuntime).not.toHaveBeenCalled()
    finishCancel()
    await Promise.resolve()
    expect(retryRuntime).toHaveBeenCalledOnce()
    expect(onRetryStarted).toHaveBeenCalledOnce()
    finishRetry()
    await action
    const failedCancel = vi.fn(async () => { throw new Error('cancel') })
    await expect(cancelAndRetryRuntime({ cancelRuntime: failedCancel, retryRuntime }, onRetryStarted)).rejects.toThrow('cancel')
    expect(retryRuntime).toHaveBeenCalledOnce()
  })
})
