import { Modal, Popover, SegmentedControl, Select, Tabs } from '@thewrong/ui'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api, JobSnapshot, Model } from '@/lib/api'
import { ApiError } from '@/lib/api'
import { initialJobEventsState, type JobEventsState } from '@/lib/jobEvents'
import type { RefreshResult } from '@/lib/modelsContext'
import type { RuntimeReconfigureResult, RuntimeState } from '@shared/ipc'
import { snapshot } from './fixtures'
import { findElement, HookHarness, type Element } from './hookHarness'

const mocks = vi.hoisted(() => ({
  jobs: {} as Record<string, unknown>,
  restarted: [] as string[],
  models: { models: null as unknown, error: null as string | null, revision: 1, refresh: async (): Promise<string> => 'ok', pullJobs: {} as Record<string, string>, setPullJob: (() => {}) as (modelId: string, jobId: string) => void }
}))
vi.mock('react', async (original) => { const harness = await import('./hookHarness'); return { ...await original<typeof import('react')>(), ...harness, useMemo: (factory: () => unknown, deps: unknown[]) => harness.useCallback(factory, deps)() } })
vi.mock('@/hooks/useJob', async () => {
  const { useEffect } = await import('./hookHarness')
  return { useJob: (id: string | null, onUpdate?: (state: JobEventsState) => void) => { const state = ((id && mocks.jobs[id]) ?? initialJobEventsState) as JobEventsState; useEffect(() => { onUpdate?.(state) }, [onUpdate, state]); return state } }
})
vi.mock('@/hooks/useJobs', () => ({ useJobRestart: () => (id: string) => { mocks.restarted.push(id); if ((mocks.jobs[id] as { error?: unknown } | undefined)?.error) delete mocks.jobs[id] } }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => mocks.models }))
import { DEVICE_APPLY_FAILED, RuntimeSetting, RUNTIME_APPLY_FAILED, RUNTIME_BUSY, RUNTIME_REFUSALS } from '@/features/prepare/RuntimeSetting'
import { ModelRow } from '@/features/prepare/ModelRow'
import { ModelSettings } from '@/features/prepare/ModelSettings'
import { ModelDetailList } from '@/features/prepare/ModelDetails'
import { RUNTIME_PROJECT_OPEN, SettingsModal } from '@/features/prepare/SettingsModal'
import { ErrorSharingSetting } from '@/features/errors/ErrorSharingSetting'
import { UsageSharingSetting } from '@/features/usage/UsageSharingSetting'
import { FolderPreferences } from '@/features/start/FolderSettings'
import { ThemePopover } from '@/features/theme/ThemePopover'
import { ThemeSetting } from '@/features/theme/ThemeSetting'
import { THEME_KEY } from '@/features/theme/theme'
import { IconAction } from '@/features/songs/IconAction'
import { Spinner } from '@/components/Spinner'

const bridge = {
  platform: 'win32' as string,
  reconfigureRuntime: vi.fn(async (): Promise<RuntimeReconfigureResult> => ({ ok: true })),
  changeRuntimeDevice: vi.fn(async (): Promise<RuntimeReconfigureResult> => ({ ok: true })),
  openExternal: vi.fn(async () => {})
}
let harness: HookHarness | undefined
beforeEach(() => {
  bridge.platform = 'win32'
  bridge.reconfigureRuntime.mockReset().mockResolvedValue({ ok: true })
  bridge.changeRuntimeDevice.mockReset().mockResolvedValue({ ok: true })
  bridge.openExternal.mockReset().mockResolvedValue(undefined)
  mocks.jobs = {}
  mocks.restarted = []
  mocks.models = { models: null, error: null, revision: 1, refresh: vi.fn(async (): Promise<string> => 'ok'), pullJobs: {}, setPullJob: () => {} }
  vi.stubGlobal('window', { thebooth: bridge })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await harness!.flush() }
function text(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  if (typeof node === 'object' && node !== null && 'props' in node) return text((node as Element).props.children as ReactNode)
  return ''
}
function icon(label: string): Element | undefined {
  return findElement(harness!.tree, (item) => item.type === IconAction && item.props.label === label)
}
function confirmDialog(title: string): Element | undefined {
  return findElement(harness!.tree, (item) => item.type === Modal && item.props.title === title && item.props.open === true)
}
function choose(title: string, label: string): void {
  const dialog = confirmDialog(title)
  if (!dialog) throw new Error(`확인 창이 없습니다: ${title}`)
  const button = findElement(dialog.props.footer as ReactNode, (item) => item.props.children === label && typeof item.props.onClick === 'function')
  if (!button) throw new Error(`버튼이 없습니다: ${label}`)
  ;(button.props.onClick as () => void)()
}
function alertText(): string { return text(findElement(harness!.tree, (item) => item.props.role === 'alert')?.props.children as ReactNode) }

describe('실행 환경: 셀렉트 + 적용', () => {
  const ready: RuntimeState = { status: 'ready', variant: 'cpu' }
  let api: { listJobs: ReturnType<typeof vi.fn> }
  beforeEach(() => { api = { listJobs: vi.fn(async (): Promise<JobSnapshot[]> => []) } })
  async function mount(state: RuntimeState = ready, blockedReason: string | null = null): Promise<void> {
    harness = new HookHarness(() => RuntimeSetting({ state, api: api as unknown as Api, blockedReason })); await settle()
  }
  const select = () => findElement(harness!.tree, (item) => item.type === Select)!
  const apply = () => findElement(harness!.tree, (item) => item.props.children === '적용' && typeof item.props.onClick === 'function')!

  it('지금 구성 로직이 지원하는 실행 환경만 고를 수 있다(Windows: GPU·CPU, macOS: 하나). 문장형 설명은 없다', async () => {
    await mount()
    expect(text(harness!.tree)).toContain('실행 환경')
    expect(select().props.options).toEqual([{ value: 'gpu', label: 'NVIDIA GPU' }, { value: 'cpu', label: 'CPU' }])
    expect(select().props.value).toBe('cpu')
    expect(text(harness!.tree)).not.toContain('준비되었습니다')
    expect(text(harness!.tree)).not.toContain('사용하도록 설정')
    harness!.unmount()
    bridge.platform = 'darwin'
    await mount({ status: 'ready', variant: 'default' })
    expect(select().props.options).toEqual([{ value: 'default', label: 'Apple Silicon (MPS)' }])
    expect(select().props.disabled).toBe(true)
    expect(apply().props.disabled).toBe(true)
  })

  it('지금과 같은 실행 환경이면 [적용]이 꺼져 있고, 다른 것을 고르면 켜진다', async () => {
    await mount()
    expect(select().props.disabled).toBe(false)
    expect(apply().props.disabled).toBe(true)
    ;(apply().props.onClick as () => void)(); await settle()
    expect(api.listJobs).not.toHaveBeenCalled()
    ;(select().props.onValueChange as (value: string) => void)('gpu'); await settle()
    expect(apply().props.disabled).toBe(false)
    ;(select().props.onValueChange as (value: string) => void)('cpu'); await settle()
    expect(apply().props.disabled).toBe(true)
  })

  it('적용은 진행 중 작업이 없을 때 확인을 받아 고른 실행 환경으로 재구성을 요청하고, 그동안 진행 표시를 보인다', async () => {
    let finish: () => void = () => {}
    bridge.reconfigureRuntime.mockImplementation(() => new Promise<RuntimeReconfigureResult>((resolve) => { finish = () => resolve({ ok: true }) }))
    await mount()
    ;(select().props.onValueChange as (value: string) => void)('gpu'); await settle()
    ;(apply().props.onClick as () => void)(); await settle()
    expect(api.listJobs).toHaveBeenCalledOnce()
    expect(bridge.reconfigureRuntime).not.toHaveBeenCalled()
    expect(text(confirmDialog('실행 환경 다시 구성')!.props.children as ReactNode)).toContain('NVIDIA GPU(으)로')
    choose('실행 환경 다시 구성', '적용'); await settle()
    expect(bridge.reconfigureRuntime).toHaveBeenCalledWith('gpu')
    expect(text(findElement(harness!.tree, (item) => item.props.role === 'status')?.props.children as ReactNode)).toContain('다시 구성하는 중')
    expect(apply().props.disabled).toBe(true)
    finish(); await settle()
    expect(apply().props.disabled).toBe(false)
  })

  const pickGpu = async () => { ;(select().props.onValueChange as (value: string) => void)('gpu'); await settle() }

  it('확인에서 취소하면 요청하지 않는다', async () => {
    await mount(); await pickGpu()
    ;(apply().props.onClick as () => void)(); await settle()
    choose('실행 환경 다시 구성', '취소'); await settle()
    expect(bridge.reconfigureRuntime).not.toHaveBeenCalled()
  })

  it('작업(분리·받기 등)이 진행 중이면 막고 안내한다', async () => {
    api.listJobs.mockResolvedValue([snapshot({ kind: 'make', status: 'running' }), snapshot({ id: 'b', status: 'done' })])
    await mount(); await pickGpu()
    ;(apply().props.onClick as () => void)(); await settle()
    expect(alertText()).toBe(RUNTIME_BUSY)
    expect(confirmDialog('실행 환경 다시 구성')).toBeUndefined()
    expect(bridge.reconfigureRuntime).not.toHaveBeenCalled()
    api.listJobs.mockResolvedValue([snapshot({ kind: 'pull', status: 'queued' })])
    ;(apply().props.onClick as () => void)(); await settle()
    expect(alertText()).toBe(RUNTIME_BUSY)
  })

  it('열린 프로젝트가 있으면 막고, 재구성 요청이 실패하면 안내한다', async () => {
    await mount(ready, RUNTIME_PROJECT_OPEN); await pickGpu()
    ;(apply().props.onClick as () => void)(); await settle()
    expect(alertText()).toBe(RUNTIME_PROJECT_OPEN)
    expect(api.listJobs).not.toHaveBeenCalled()
    harness!.unmount()
    bridge.reconfigureRuntime.mockRejectedValue(new Error('실패'))
    await mount(); await pickGpu()
    ;(apply().props.onClick as () => void)(); await settle()
    choose('실행 환경 다시 구성', '적용'); await settle()
    expect(alertText()).toBe(RUNTIME_APPLY_FAILED)
  })

  it('메인이 거부하면 이유별로 안내한다(문구 비교 없이 결과의 reason으로)', async () => {
    for (const reason of ['busy', 'jobs-unknown', 'in-progress', 'unsupported-gpu', 'old-driver'] as const) {
      bridge.reconfigureRuntime.mockResolvedValueOnce({ ok: false, reason })
      await mount(); await pickGpu()
      ;(apply().props.onClick as () => void)(); await settle()
      choose('실행 환경 다시 구성', '적용'); await settle()
      expect(alertText()).toBe(RUNTIME_REFUSALS[reason])
      harness!.unmount()
    }
    expect(RUNTIME_REFUSALS.busy).toBe(RUNTIME_BUSY)
    expect(new Set(Object.values(RUNTIME_REFUSALS)).size).toBe(5)
    expect(RUNTIME_REFUSALS['old-driver']).toBe('그래픽카드 드라이버가 오래돼 GPU로 계산할 수 없어요. 드라이버를 업데이트한 뒤 다시 골라 주세요.')
    harness = undefined
  })

  const change = async (value: string) => { ;(select().props.onValueChange as (value: string) => void)(value); await settle(); ;(apply().props.onClick as () => void)(); await settle() }

  it('Windows에서 GPU 환경이 설치돼 있으면 프로젝트가 열려 있어도 재설치 없이 장치만 바꾼다', async () => {
    await mount({ status: 'ready', variant: 'cu132' }, RUNTIME_PROJECT_OPEN)
    await change('cpu')
    const message = text(confirmDialog('계산 장치 바꾸기')!.props.children as ReactNode)
    expect(message).toContain('처리 엔진을 다시 시작해 CPU로 계산할까요?')
    expect(message).not.toContain('다시 받습니다')
    choose('계산 장치 바꾸기', '적용'); await settle()
    expect(bridge.changeRuntimeDevice).toHaveBeenCalledWith('cpu')
    expect(bridge.reconfigureRuntime).not.toHaveBeenCalled()
  })

  it('CPU로 바꿔 둔 GPU 환경은 CPU로 보이고, GPU로 되돌려도 재설치하지 않는다', async () => {
    await mount({ status: 'ready', variant: 'cu132', device: 'cpu' }, RUNTIME_PROJECT_OPEN)
    expect(select().props.value).toBe('cpu')
    await change('gpu')
    choose('계산 장치 바꾸기', '적용'); await settle()
    expect(bridge.changeRuntimeDevice).toHaveBeenCalledWith('auto')
    expect(bridge.reconfigureRuntime).not.toHaveBeenCalled()
  })

  it.each(['cu126', 'cu132'] as const)('깔린 GPU용(%s)이 카드와 안 맞으면 GPU로 되돌릴 때 확인을 받아 다시 구성하고, 프로젝트가 열려 있으면 막는다', async (variant) => {
    const state: RuntimeState = { status: 'ready', variant, device: 'cpu', reinstallForGpu: true }
    await mount(state, RUNTIME_PROJECT_OPEN)
    expect(select().props.value).toBe('cpu')
    await change('gpu')
    expect(alertText()).toBe(RUNTIME_PROJECT_OPEN)
    harness!.unmount()
    await mount(state)
    await change('gpu')
    choose('실행 환경 다시 구성', '적용'); await settle()
    expect(bridge.reconfigureRuntime).toHaveBeenCalledWith('gpu')
    expect(bridge.changeRuntimeDevice).not.toHaveBeenCalled()
  })

  it('CPU 환경만 설치돼 있으면 GPU는 재설치하고, 프로젝트가 열려 있으면 막는다', async () => {
    await mount({ status: 'ready', variant: 'cpu', device: 'cpu' }, RUNTIME_PROJECT_OPEN)
    await change('gpu')
    expect(alertText()).toBe(RUNTIME_PROJECT_OPEN)
    harness!.unmount()
    await mount({ status: 'ready', variant: 'cpu', device: 'cpu' })
    await change('gpu')
    choose('실행 환경 다시 구성', '적용'); await settle()
    expect(bridge.reconfigureRuntime).toHaveBeenCalledWith('gpu')
    expect(bridge.changeRuntimeDevice).not.toHaveBeenCalled()
  })

  it('장치 바꾸기가 거부되거나 실패하면 이유를 보인다', async () => {
    bridge.changeRuntimeDevice.mockResolvedValueOnce({ ok: false, reason: 'busy' }).mockRejectedValueOnce(new Error('저장 실패'))
    await mount({ status: 'ready', variant: 'cu132' })
    await change('cpu'); choose('계산 장치 바꾸기', '적용'); await settle()
    expect(alertText()).toBe(RUNTIME_BUSY)
    ;(apply().props.onClick as () => void)(); await settle(); choose('계산 장치 바꾸기', '적용'); await settle()
    expect(alertText()).toBe(DEVICE_APPLY_FAILED)
  })

  it('개발 실행과 CPU로 바꿔 둔 맥에서도 장치를 되돌릴 수 있다', async () => {
    bridge.platform = 'darwin'
    await mount({ status: 'ready', variant: 'development' })
    expect((select().props.options as { value: string }[]).map(({ value }) => value)).toEqual(['development', 'cpu'])
    await change('cpu'); choose('계산 장치 바꾸기', '적용'); await settle()
    expect(bridge.changeRuntimeDevice).toHaveBeenCalledWith('cpu')
    harness!.unmount()
    await mount({ status: 'ready', variant: 'default', device: 'cpu' })
    expect(select().props.value).toBe('cpu')
    await change('default'); choose('계산 장치 바꾸기', '적용'); await settle()
    expect(bridge.changeRuntimeDevice).toHaveBeenLastCalledWith('auto')
  })
})

const model = (changes: Partial<Model> = {}): Model => ({
  id: 'htdemucs', arch: 'htdemucs', purpose: 'vocal-separation', description: '보컬 전체를 빼요.',
  details: { keeps: '리드 보컬을 빼요.', fits: '독창 위주 곡.', speed: '빠름' },
  license: 'MIT (Demucs, Meta Platforms — github.com/adefossez/demucs LICENSE)', license_name: 'MIT', license_url: 'https://github.com/adefossez/demucs/blob/main/LICENSE',
  size: 84_025_461, installed: false, supported: true, ...changes
})

describe('모델 한 줄: 아이콘 버튼·용량·설명·라이선스', () => {
  let api: { pullModel: ReturnType<typeof vi.fn>; deleteModel: ReturnType<typeof vi.fn>; cancelJob: ReturnType<typeof vi.fn> }
  const onJob = vi.fn()
  const onForget = vi.fn()
  let onCompleted: ReturnType<typeof vi.fn<() => Promise<RefreshResult>>>
  beforeEach(() => {
    api = { pullModel: vi.fn(async () => ({ job_id: 'job-new' })), deleteModel: vi.fn(async () => ({ deleted: 2 })), cancelJob: vi.fn(async () => ({ ok: true })) }
    onJob.mockClear()
    onForget.mockClear()
    onCompleted = vi.fn(async (): Promise<RefreshResult> => 'ok')
  })
  async function mount(value: Model, jobId?: string): Promise<void> {
    harness = new HookHarness(() => ModelRow({ model: value, api: api as unknown as Api, jobId, onJob, onForget, onCompleted, revision: 1 })); await settle()
  }

  it('미설치는 + 설치 버튼, 용량은 버튼 묶음 맨 왼쪽, 유형 태그·속도 라벨 없이 설명을 펼쳐 보인다', async () => {
    await mount(model())
    const actions = findElement(harness!.tree, (item) => item.type === 'div' && Array.isArray(item.props.children) && findElement(item.props.children as ReactNode, (child) => child.type === IconAction) !== undefined && String(item.props.className).includes('shrink-0'))!
    const children = (actions.props.children as ReactNode[]).flat().filter(Boolean) as Element[]
    expect(text(children[0])).toBe('84MB')
    expect(icon('설치')?.props.icon).toBe('plus')
    expect(icon('재설치')).toBeUndefined()
    expect(icon('삭제')).toBeUndefined()
    const all = text(harness!.tree)
    const detail = findElement(harness!.tree, (item) => item.type === ModelDetailList)!
    expect(text(ModelDetailList(detail.props as Parameters<typeof ModelDetailList>[0]))).toBe('하는 일 · 리드 보컬을 빼요.어울리는 곡 · 독창 위주 곡.')
    expect(findElement(harness!.tree, (item) => item.type === 'details')).toBeUndefined()
    expect(all).not.toContain('속도')
    expect(all).not.toContain('보컬 분리')
    ;(icon('설치')!.props.onClick as () => void)(); await settle()
    expect(api.pullModel).toHaveBeenCalledWith('htdemucs', {})
    expect(onJob).toHaveBeenCalledWith('htdemucs', 'job-new')
  })

  it('설치됨은 재설치·삭제 아이콘 버튼이고, 삭제는 확인 후 지우고 목록을 다시 읽는다', async () => {
    await mount(model({ installed: true }))
    expect(icon('설치')).toBeUndefined()
    expect(icon('재설치')?.props.icon).toBe('reinstall')
    expect(icon('삭제')?.props.icon).toBe('trash')
    ;(icon('삭제')!.props.onClick as () => void)(); await settle()
    expect(confirmDialog('모델 삭제')).toBeDefined()
    expect(api.deleteModel).not.toHaveBeenCalled()
    choose('모델 삭제', '취소'); await settle()
    expect(api.deleteModel).not.toHaveBeenCalled()
    ;(icon('삭제')!.props.onClick as () => void)(); await settle()
    choose('모델 삭제', '삭제'); await settle()
    expect(api.deleteModel).toHaveBeenCalledWith('htdemucs')
    expect(onCompleted).toHaveBeenCalledOnce()
  })

  it('이번 실행에서 받은 모델을 지우면 그 받기 작업을 잊고, 지우지 못하면 잊지 않는다', async () => {
    await mount(model({ installed: true }), 'job-old')
    api.deleteModel.mockRejectedValueOnce(new ApiError(409, '사용 중'))
    ;(icon('삭제')!.props.onClick as () => void)(); await settle()
    choose('모델 삭제', '삭제'); await settle()
    expect(onForget).not.toHaveBeenCalled()
    ;(icon('삭제')!.props.onClick as () => void)(); await settle()
    choose('모델 삭제', '삭제'); await settle()
    expect(onForget).toHaveBeenCalledExactlyOnceWith('htdemucs', 'job-old')
  })

  it('재설치는 확인 후 force로 받고, 사용 중(409)이면 서버 안내를 보인다', async () => {
    await mount(model({ installed: true }))
    ;(icon('재설치')!.props.onClick as () => void)(); await settle()
    choose('모델 재설치', '재설치'); await settle()
    expect(api.pullModel).toHaveBeenCalledWith('htdemucs', { force: true })
    expect(onJob).toHaveBeenCalledWith('htdemucs', 'job-new')
    api.deleteModel.mockRejectedValue(new ApiError(409, '진행 중인 작업이 있어 지금은 모델을 지울 수 없습니다.'))
    ;(icon('삭제')!.props.onClick as () => void)(); await settle()
    choose('모델 삭제', '삭제'); await settle()
    expect(alertText()).toBe('진행 중인 작업이 있어 지금은 모델을 지울 수 없습니다.')
  })

  it('삭제·재설치가 실패해도(일부만 지웠을 수 있음) 설치 상태를 다시 읽는다', async () => {
    api.deleteModel.mockRejectedValue(new ApiError(409, '다른 프로그램이 모델 파일을 쓰고 있어요.'))
    await mount(model({ installed: true }))
    ;(icon('삭제')!.props.onClick as () => void)(); await settle()
    choose('모델 삭제', '삭제'); await settle()
    expect(alertText()).toBe('다른 프로그램이 모델 파일을 쓰고 있어요.')
    expect(onCompleted).toHaveBeenCalledOnce()
    api.pullModel.mockRejectedValue(new ApiError(409, '다른 프로그램이 모델 파일을 쓰고 있어요.'))
    ;(icon('재설치')!.props.onClick as () => void)(); await settle()
    choose('모델 재설치', '재설치'); await settle()
    expect(onCompleted).toHaveBeenCalledTimes(2)
  })

  it('받는 중이면 설치·삭제 대신 진행률과 받기 취소를 보인다', async () => {
    mocks.jobs['job-1'] = { ...initialJobEventsState, snapshot: snapshot({ id: 'job-1', kind: 'pull', status: 'running', stage: 'download', progress: 0.5 }) } satisfies JobEventsState
    await mount(model({ installed: true }), 'job-1')
    expect(icon('삭제')).toBeUndefined()
    expect(icon('재설치')).toBeUndefined()
    expect(icon('받기 취소')).toBeDefined()
    expect(text(harness!.tree)).toContain('50%')
  })

  it('라이선스는 "License – MIT"와 브라우저로 여는 링크 버튼, 명시 없으면 "License – 명시 없음"만', async () => {
    await mount(model())
    expect(text(harness!.tree)).toContain('License – MIT')
    expect(text(harness!.tree)).not.toContain('Meta Platforms')
    expect(icon('브라우저에서 열기')?.props.icon).toBe('link')
    ;(icon('브라우저에서 열기')!.props.onClick as () => void)(); await settle()
    expect(bridge.openExternal).toHaveBeenCalledWith('https://github.com/adefossez/demucs/blob/main/LICENSE')
    harness!.unmount()
    await mount(model({ id: 'melband-roformer-karaoke', license: '명시 없음 (원 배포처에 라이선스 표기 없음 — 받기 전에 사용 조건을 직접 판단)', license_name: null, license_url: null }))
    expect(text(harness!.tree)).toContain('License – 명시 없음')
    expect(text(harness!.tree)).not.toContain('직접 판단')
    expect(icon('브라우저에서 열기')).toBeUndefined()
  })

  it('아이콘 버튼의 접근 가능한 이름에 모델 이름을 넣어 행마다 구분하고, 툴팁(label)은 짧게 둔다', async () => {
    await mount(model())
    expect(icon('설치')?.props.ariaLabel).toBe('htdemucs 설치')
    expect(icon('브라우저에서 열기')?.props.ariaLabel).toBe('htdemucs 라이선스 열기')
    harness!.unmount()
    await mount(model({ installed: true }))
    expect(icon('재설치')?.props.ariaLabel).toBe('htdemucs 재설치')
    expect(icon('삭제')?.props.ariaLabel).toBe('htdemucs 삭제')
    harness!.unmount()
    mocks.jobs['job-1'] = { ...initialJobEventsState, snapshot: snapshot({ id: 'job-1', kind: 'pull', status: 'running', stage: 'download', progress: 0.5 }) } satisfies JobEventsState
    await mount(model(), 'job-1')
    expect(icon('받기 취소')?.props.ariaLabel).toBe('htdemucs 받기 취소')
  })

  it('진행 연결이 끊긴 뒤 설치를 다시 눌러 같은 작업 id가 돌아와도 연결을 다시 열어 진행·완료를 보인다(만들기 창과 같음)', async () => {
    let jobId = 'job-7'
    const lost = '작업 진행 상황에 다시 연결할 수 없습니다.'
    api.pullModel.mockResolvedValue({ job_id: 'job-7' })
    mocks.jobs['job-7'] = { ...initialJobEventsState, snapshot: snapshot({ id: 'job-7', kind: 'pull', status: 'running', stage: 'download', progress: 0.2 }) } satisfies JobEventsState
    const sameOnJob = (_modelId: string, id: string) => { jobId = id; harness!.rerender() }
    harness = new HookHarness(() => ModelRow({ model: model(), api: api as unknown as Api, jobId, onJob: sameOnJob, onForget, onCompleted, revision: 1 })); await settle()
    mocks.jobs['job-7'] = { ...(mocks.jobs['job-7'] as JobEventsState), error: lost }; harness.rerender(); await settle()
    expect(alertText()).toBe(lost)
    ;(icon('설치')!.props.onClick as () => void)(); await settle()
    expect(api.pullModel).toHaveBeenCalledOnce()
    expect(mocks.restarted).toEqual(['job-7'])
    expect(alertText()).toBe('')
    expect(findElement(harness.tree, (item) => item.type === Spinner)).toBeDefined()
    mocks.jobs['job-7'] = { ...initialJobEventsState, snapshot: snapshot({ id: 'job-7', kind: 'pull', status: 'running', stage: 'download', progress: 0.6 }) } satisfies JobEventsState
    harness.rerender(); await settle()
    expect(text(harness.tree)).toContain('60%')
    mocks.jobs['job-7'] = { ...initialJobEventsState, snapshot: snapshot({ id: 'job-7', kind: 'pull', status: 'done' }) } satisfies JobEventsState
    harness.rerender(); await settle()
    expect(onCompleted).toHaveBeenCalledOnce()
    expect(onForget).not.toHaveBeenCalled()
  })

  it('처리 엔진에 기록이 없는(404) 옛 작업은 오류 줄을 남기지 않고 표에서 지운다. 이 줄에서 지켜본 작업은 지우지 않는다', async () => {
    mocks.jobs.old = { ...initialJobEventsState, error: '작업 기록을 찾을 수 없습니다.' } satisfies JobEventsState
    await mount(model({ installed: true }), 'old')
    expect(onForget).toHaveBeenCalledExactlyOnceWith('htdemucs', 'old')
    harness!.unmount(); onForget.mockClear()
    mocks.jobs.seen = { ...initialJobEventsState, snapshot: snapshot({ id: 'seen', kind: 'pull', status: 'running' }) } satisfies JobEventsState
    await mount(model(), 'seen')
    mocks.jobs.seen = { ...(mocks.jobs.seen as JobEventsState), error: '작업 기록을 찾을 수 없습니다.' }; harness!.rerender(); await settle()
    expect(onForget).not.toHaveBeenCalled()
    expect(alertText()).toBe('작업 기록을 찾을 수 없습니다.')
  })

  it.each(['failed', 'stale'] as const)('받기가 끝난 뒤 목록 다시 읽기가 %s면 설치(+) 대신 회전 표시를 두고, 목록이 실제로 갱신되면(revision 증가) +를 준다', async (result) => {
    let revision = 1
    onCompleted.mockResolvedValue(result)
    mocks.jobs['job-d'] = { ...initialJobEventsState, snapshot: snapshot({ id: 'job-d', kind: 'pull', status: 'done' }) } satisfies JobEventsState
    harness = new HookHarness(() => ModelRow({ model: model(), api: api as unknown as Api, jobId: 'job-d', onJob, onForget, onCompleted, revision })); await settle()
    expect(onCompleted).toHaveBeenCalledOnce()
    expect(icon('설치')).toBeUndefined()
    expect(findElement(harness.tree, (item) => item.type === Spinner)).toBeDefined()
    revision = 2; harness.rerender(); await settle()
    expect(icon('설치')).toBeDefined()
  })

  it('받기가 끝난 뒤 목록 다시 읽기가 ok인데 여전히 미설치면 바로 설치(+)를 다시 준다', async () => {
    mocks.jobs['job-d'] = { ...initialJobEventsState, snapshot: snapshot({ id: 'job-d', kind: 'pull', status: 'done' }) } satisfies JobEventsState
    await mount(model(), 'job-d')
    expect(onCompleted).toHaveBeenCalledOnce()
    expect(icon('설치')).toBeDefined()
  })

  it('설치를 같은 순간에 두 번 눌러도(다시 그리기 전) 받기 요청은 한 번이다', async () => {
    await mount(model())
    const install = icon('설치')!.props.onClick as () => void
    install(); install(); await settle()
    expect(api.pullModel).toHaveBeenCalledOnce()
  })

  it('요청·삭제 중 회전 표시에는 스크린 리더용 상태 문구가 붙는다', async () => {
    const status = () => text(findElement(harness!.tree, (item) => item.props.role === 'status')?.props.children as ReactNode)
    let finishDelete: () => void = () => {}
    api.deleteModel.mockImplementation(() => new Promise((resolve) => { finishDelete = () => resolve({ deleted: 2 }) }))
    await mount(model({ installed: true }))
    const region = findElement(harness!.tree, (item) => item.props.role === 'status')
    expect(region).toBeDefined()
    expect(status()).toBe('')
    ;(icon('삭제')!.props.onClick as () => void)(); await settle()
    choose('모델 삭제', '삭제'); await settle()
    expect(icon('삭제')).toBeUndefined()
    expect(status()).toBe('htdemucs 삭제하는 중')
    expect(findElement(harness!.tree, (item) => item.type === Spinner)).toBeDefined()
    finishDelete(); await settle()
    harness!.unmount()
    let finishPull: () => void = () => {}
    api.pullModel.mockImplementation(() => new Promise((resolve) => { finishPull = () => resolve({ job_id: 'job-new' }) }))
    await mount(model())
    ;(icon('설치')!.props.onClick as () => void)(); await settle()
    expect(status()).toBe('htdemucs 요청하는 중')
    finishPull(); await settle()
    harness!.unmount()
    await mount(model(), 'job-unknown')
    expect(findElement(harness!.tree, (item) => item.type === Spinner)).toBeDefined()
    expect(status()).toBe('')
  })
})

describe('모델 목록과 환경 설정 모달', () => {
  it('유형별 섹션(보컬 분리 / 음높이 추출 / 가사 정렬 / 도구)으로 나누고 안내 문장은 없다', async () => {
    mocks.models.models = [
      model({ id: 'ffmpeg-macos-arm64', purpose: 'tool' }), model({ id: 'whisper-large-v3', purpose: 'lyrics-alignment' }),
      model({ id: 'htdemucs' }), model({ id: 'rmvpe', purpose: 'pitch-extraction' }), model({ id: 'melband-roformer' }),
      model({ id: 'ffmpeg-windows-x64', purpose: 'tool', supported: false })
    ]
    harness = new HookHarness(() => ModelSettings({ api: {} as Api, jobs: {}, onJob: () => {}, onForget: () => {} })); await settle()
    const sections = (findElement(harness.tree, (item) => item.type === 'section')!.props.children as ReactNode[]).flat().filter((item): item is Element => typeof item === 'object' && item !== null && 'type' in item && (item as Element).type === 'section')
    expect(sections.map((section) => section.props['aria-label'])).toEqual(['보컬 분리', '음높이 추출', '가사 정렬', '도구'])
    const ids = (section: Element) => ((findElement(section, (item) => item.type === 'ul')!.props.children as Element[])).map((row) => row.props.model as Model).map((value) => value.id)
    expect(ids(sections[0])).toEqual(['htdemucs', 'melband-roformer'])
    expect(ids(sections[3])).toEqual(['ffmpeg-macos-arm64'])
    expect(text(harness.tree)).not.toContain('한 번만 받으면')
    expect(text(harness.tree)).not.toContain('FCPE')
  })

  it('일반 탭에 테마·폴더·오류 정보 보내기, 환경 탭에 실행 환경·모델이 있고, 처리 엔진이 없으면 폴더·모델 대신 안내를 보인다', async () => {
    const props = { open: true, onClose: vi.fn(), tab: 'general' as const, onTabChange: vi.fn(), runtime: { status: 'ready', variant: 'cpu' } as RuntimeState, projectOpen: true }
    harness = new HookHarness(() => SettingsModal({ ...props, sidecar: { status: 'ready', baseUrl: 'http://127.0.0.1:1', token: 't' } })); await settle()
    const modal = findElement(harness.tree, (item) => item.type === Modal && item.props.title === '환경 설정')!
    expect(modal.props.open).toBe(true)
    const tabs = findElement(modal, (item) => item.type === Tabs)!
    expect(tabs.props.value).toBe('general')
    ;(tabs.props.onValueChange as (tab: string) => void)('environment'); expect(props.onTabChange).toHaveBeenCalledWith('environment')
    const [general, environment] = tabs.props.items as { label: string; content: ReactNode }[]
    const has = (node: ReactNode, type: unknown) => findElement(node, (item) => item.type === type) !== undefined
    expect([general.label, environment.label]).toEqual(['일반', '환경'])
    expect([ThemeSetting, FolderPreferences, ErrorSharingSetting, UsageSharingSetting].every((type) => has(general.content, type))).toBe(true)
    expect([RuntimeSetting, ModelSettings].every((type) => has(environment.content, type))).toBe(true)
    expect(findElement(environment.content, (item) => item.type === RuntimeSetting)?.props.blockedReason).toBe(RUNTIME_PROJECT_OPEN)
    ;(modal.props.onClose as () => void)()
    expect(props.onClose).toHaveBeenCalledOnce()
    harness.unmount()
    harness = new HookHarness(() => SettingsModal({ ...props, projectOpen: false, sidecar: { status: 'starting' } })); await settle()
    expect(findElement(harness.tree, (item) => item.type === RuntimeSetting)?.props.blockedReason).toBeNull()
    expect(findElement(harness.tree, (item) => item.type === FolderPreferences)).toBeUndefined()
    const waiting = findElement(harness.tree, (item) => item.type === Tabs)!.props.items as { content: ReactNode }[]
    expect(waiting.map(({ content }) => text(content))).toEqual([expect.stringContaining('폴더를 확인할'), expect.stringContaining('모델을 확인할')])
  })

  it('테마 목록은 Esc와 Tab에서 닫히고 버튼으로 돌아가며, Esc는 설정 창까지 닫지 않는다', async () => {
    const listeners = new Set<(event: unknown) => void>()
    vi.stubGlobal('window', { thebooth: bridge, addEventListener: (_: string, listener: (event: unknown) => void) => { listeners.add(listener) }, removeEventListener: (_: string, listener: (event: unknown) => void) => { listeners.delete(listener) } })
    harness = new HookHarness(() => ThemePopover({ label: '테마 선택', value: 'default', mode: 'light', className: '', onPick: () => {} })); await settle()
    const popover = () => findElement(harness!.tree, (item) => item.type === Popover)!
    const focus = vi.fn()
    const trigger = popover().props.trigger as ReactElement<{ ref: { current: unknown } }>
    trigger.props.ref.current = { focus }
    const press = async (key: string) => {
      const stopPropagation = vi.fn()
      for (const listener of listeners) listener({ key, isComposing: false, stopPropagation })
      await settle()
      return stopPropagation.mock.calls.length
    }
    for (const [key, stopped] of [['Escape', 1], ['Tab', 0]] as const) {
      focus.mockClear();
      (popover().props.onOpenChange as (open: boolean) => void)(true); await settle()
      expect(await press('ArrowRight')).toBe(0)
      expect(popover().props.open).toBe(true)
      expect(await press(key)).toBe(stopped)
      expect([popover().props.open, focus.mock.calls.length, listeners.size]).toEqual([false, 1, 0])
    }
    focus.mockClear();
    (popover().props.onOpenChange as (open: boolean) => void)(true); await settle()
    ;(popover().props.content as ReactElement<{ onPick: (theme: string) => void }>).props.onPick('rpg'); await settle()
    expect([popover().props.open, focus.mock.calls.length]).toEqual([false, 1])
  })

  it('테마와 밝기는 따로 고르고, 한쪽을 바꿔도 다른 쪽이 남은 채 바로 적용하고 저장한다', async () => {
    const dataset: Record<string, string> = {}
    const classes = new Set<string>()
    const setItem = vi.fn()
    const setAppIcon = vi.fn(async () => {})
    const setWindowColors = vi.fn(async () => {})
    const context = { fillStyle: '', fillRect: () => {}, getImageData: () => ({ data: context.fillStyle.split(' ').map(Number) }) }
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: (name: string) => ({ '--color-surface': classes.has('dark') ? '1 2 3 255' : '255 255 255 255', '--color-titlebar': '58 28 110 255' })[name] ?? '16 32 48 255' }))
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }), documentElement: { dataset, classList: { toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name) }, contains: (name: string) => classes.has(name) } } })
    vi.stubGlobal('window', { thebooth: { ...bridge, setAppIcon, setWindowColors }, localStorage: { setItem }, addEventListener: () => {}, removeEventListener: () => {} })
    harness = new HookHarness(() => ThemeSetting()); await settle()
    const control = () => findElement(harness!.tree, (item) => item.type === SegmentedControl && item.props['aria-label'] === '밝기 선택')!
    const picker = () => findElement(harness!.tree, (item) => item.type === ThemePopover)!.props as unknown as { value: string; mode: string; onPick: (theme: string) => void }
    const shown = () => [picker().value, control().props.value]
    const pickMode = async (value: string) => { (control().props.onValueChange as (value: string) => void)(value); await settle() }
    const pickTheme = async (value: string) => { picker().onPick(value); await settle() }
    expect(shown()).toEqual(['default', 'light'])
    await pickMode('dark')
    expect(shown()).toEqual(['default', 'dark'])
    expect([dataset.theme, classes.has('dark')]).toEqual([undefined, true])
    expect(setWindowColors).toHaveBeenLastCalledWith({ surface: '#010203', titleBar: '#3a1c6e', titleBarText: '#102030' })
    await pickTheme('rpg')
    expect(shown()).toEqual(['rpg', 'dark'])
    expect([dataset.theme, classes.has('dark')]).toEqual(['rpg', true])
    await pickMode('light')
    expect(shown()).toEqual(['rpg', 'light'])
    expect(setWindowColors).toHaveBeenLastCalledWith({ surface: '#ffffff', titleBar: '#3a1c6e', titleBarText: '#102030' })
    await pickTheme('terminal')
    expect(shown()).toEqual(['terminal', 'light'])
    expect([dataset.theme, classes.has('dark')]).toEqual(['terminal', false])
    await pickTheme('synth')
    expect([dataset.theme, picker().value, picker().mode]).toEqual(['synth', 'synth', 'light'])
    expect(setItem.mock.calls).toEqual(['default-dark', 'rpg-dark', 'rpg-light', 'terminal-light', 'synth-light'].map((name) => [THEME_KEY, name]))
    expect(setAppIcon.mock.calls).toEqual([['default'], ['rpg-dark'], ['rpg-light'], ['terminal-light'], ['default']])
  })

  it('모델 받기 작업 id는 모델 목록 컨텍스트의 표를 쓴다(모달을 닫아도·만들기 창에서 시작해도 이어 보인다)', async () => {
    let open = true
    const setPullJob = vi.fn((modelId: string, jobId: string) => { mocks.models.pullJobs = { ...mocks.models.pullJobs, [modelId]: jobId } })
    mocks.models.setPullJob = setPullJob
    mocks.models.pullJobs = { rmvpe: 'job-from-make' }
    harness = new HookHarness(() => SettingsModal({ open, onClose: () => {}, tab: 'environment', onTabChange: () => {}, runtime: { status: 'ready', variant: 'cpu' }, sidecar: { status: 'ready', baseUrl: 'http://127.0.0.1:1', token: 't' }, projectOpen: false })); await settle()
    const models = () => findElement(harness!.tree, (item) => item.type === ModelSettings)!
    expect(models().props.jobs).toEqual({ rmvpe: 'job-from-make' })
    ;(models().props.onJob as (id: string, job: string) => void)('htdemucs', 'job-9'); await settle()
    expect(setPullJob).toHaveBeenCalledWith('htdemucs', 'job-9')
    open = false; harness.rerender(); await settle()
    open = true; harness.rerender(); await settle()
    expect(models().props.jobs).toEqual({ rmvpe: 'job-from-make', htdemucs: 'job-9' })
  })
})
