import type { ReactElement, ReactNode } from 'react'
import { Button, Collapsible } from '@thewrong/ui'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api, type Song } from '@/lib/api'
import { WRITE_BLOCKED_WINDOWS, type FolderCheck, type FolderSettingsState } from '@shared/writeAccess'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: [] }) }))
import { WriteHelpView } from '@/components/WriteHelpView'
import { FolderPreferences, FolderSettingsForm, FolderSetup } from '@/features/start/FolderSettings'
import { StartScreen } from '@/features/start/StartScreen'
import { ExportForm } from '@/features/songs/ExportForm'
import { useInlineExportForm } from './fixtures/exportFormHarness'
import { ExportModal } from '@/features/songs/ExportModal'
import { initialExport } from '@/features/songs/songLogic'
import type { WriteHelp } from '@/lib/folderCheck'

const unset: FolderSettingsState = {
  projectFolder: null, exportFolder: null,
  suggested: { projectFolder: '/docs/thebooth', exportFolder: '/docs/thebooth/내보내기' },
  appExecutable: 'C:\\Programs\\thebooth\\thebooth.exe', logPath: '/logs/write-failures.log'
}
const bridge = {
  platform: 'win32',
  openFolder: vi.fn(async (): Promise<string | null> => '/picked'),
  probeFolder: vi.fn<(path: string, options?: { create?: boolean }) => Promise<FolderCheck>>(async () => ({ ok: true })),
  getFolderSettings: vi.fn(async (): Promise<FolderSettingsState> => unset),
  setFolderSettings: vi.fn(async (patch: Partial<FolderSettingsState>): Promise<FolderSettingsState> => ({ ...unset, ...patch }))
}
let harness: HookHarness | undefined
let api: { probeFolder: ReturnType<typeof vi.fn> }
const blocked = () => new ApiError(400, WRITE_BLOCKED_WINDOWS, [], { error: WRITE_BLOCKED_WINDOWS, code: 'write_blocked', executable: 'C:\\runtime\\python.exe' })

beforeEach(() => {
  for (const fn of Object.values(bridge)) if (typeof fn === 'function') fn.mockClear()
  bridge.openFolder.mockImplementation(async () => '/picked')
  bridge.probeFolder.mockImplementation(async () => ({ ok: true }))
  bridge.getFolderSettings.mockImplementation(async () => unset)
  api = { probeFolder: vi.fn(async () => ({ ok: true, executable: 'C:\\runtime\\python.exe' })) }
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
function click(label: string, scope: ReactNode = harness!.tree, nth = 0): void {
  const found: Element[] = []
  findElement(scope, (item) => { if ((item.props.children === label || item.props.ariaLabel === label) && typeof item.props.onClick === 'function') found.push(item); return false })
  if (!found[nth]) throw new Error(`버튼이 없습니다: ${label}`)
  ;(found[nth].props.onClick as () => void)()
}
function helps(): WriteHelp[] {
  const found: WriteHelp[] = []
  findElement(harness!.tree, (item) => { if (item.type === WriteHelpView) found.push(item.props.help as WriteHelp); return false })
  return found
}

describe('쓰기 안내', () => {
  const help: WriteHelp = { message: WRITE_BLOCKED_WINDOWS, executables: ['thebooth.exe', 'python.exe'] }
  it('권한 차단 안내는 허용할 실행 파일과 기록 파일 위치를 보이고, 위치를 모르면 그 줄을 뺀다', async () => {
    let shown: WriteHelp = { ...help, logPath: 'C:\\Logs\\write-failures.log' }
    harness = new HookHarness(() => WriteHelpView({ help: shown })); await harness.flush()
    expect(text(harness.tree)).toContain('python.exe')
    expect(text(harness.tree)).toContain('기록 파일 위치: C:\\Logs\\write-failures.log')
    shown = help; harness.rerender(); await harness.flush()
    expect(text(harness.tree)).not.toContain('기록 파일 위치')
  })
  it('허용할 실행 파일은 접어 두었다가 누르면 펼치고, 펼침 상태를 알린다', async () => {
    harness = new HookHarness(() => WriteHelpView({ help })); await harness.flush()
    const toggle = () => findElement(harness!.tree, (item) => item.type === Button && item.props.children === '허용할 실행 파일 보기')!
    const details = () => findElement(harness!.tree, (item) => item.type === Collapsible)!
    for (const open of [false, true, false]) {
      expect(toggle().props['aria-expanded']).toBe(open)
      expect(details().props).toMatchObject({ open, unmountWhenClosed: true })
      const markup = renderToStaticMarkup(details() as unknown as ReactElement)
      if (open) expect(markup).toContain('python.exe'); else expect(markup).toBe('')
      click('허용할 실행 파일 보기'); await harness.flush()
    }
  })
})

describe('첫 실행 폴더 정하기', () => {
  async function mountSetup(onSaved = vi.fn()) {
    harness = new HookHarness(() => FolderSettingsForm({ api: api as unknown as Api, state: unset, mode: 'setup', onSaved }))
    await settle()
    return onSaved
  }

  it('제안값(문서/thebooth, 그 아래 내보내기)을 보이고, [이 위치로 시작]은 두 폴더를 메인(없으면 만들기)·사이드카로 확인한 뒤 저장한다', async () => {
    const onSaved = await mountSetup()
    expect(text(harness!.tree)).toContain('/docs/thebooth')
    expect(text(harness!.tree)).toContain('/docs/thebooth/내보내기')
    click('이 위치로 시작'); await settle()
    expect(bridge.probeFolder.mock.calls).toEqual([['/docs/thebooth', { create: true }], ['/docs/thebooth/내보내기', { create: true }]])
    expect(api.probeFolder.mock.calls).toEqual([['/docs/thebooth'], ['/docs/thebooth/내보내기']])
    expect(bridge.setFolderSettings).toHaveBeenCalledWith({ projectFolder: '/docs/thebooth', exportFolder: '/docs/thebooth/내보내기' })
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ projectFolder: '/docs/thebooth', exportFolder: '/docs/thebooth/내보내기' }))
    expect(helps()).toEqual([])
  })

  it('폴더를 저장하기 전에 받을 목록을 남기고, 저장에 실패하면 되돌린다', async () => {
    const steps: string[] = []
    harness = new HookHarness(() => FolderSettingsForm({ api: api as unknown as Api, state: unset, mode: 'setup', onSaving: () => { steps.push('남김'); return () => { steps.push('되돌림') } }, onSaved: () => { steps.push('끝') } })); await settle()
    bridge.setFolderSettings.mockImplementationOnce(async () => { steps.push('저장'); throw new Error('디스크 오류') })
    click('이 위치로 시작'); await settle()
    expect(steps).toEqual(['남김', '저장', '되돌림'])
    expect(text(harness.tree)).toContain('폴더 설정을 저장하지 못했습니다.')
    click('이 위치로 시작'); await settle()
    expect(steps.slice(3)).toEqual(['남김', '끝'])
  })

  it('저장한 뒤 다음 화면이 정해질 때까지 [이 위치로 시작]을 누른 상태로 둔다', async () => {
    const onSaved = await mountSetup()
    let next = () => {}
    onSaved.mockImplementationOnce(() => new Promise<void>((resolve) => { next = resolve }))
    const disabled = () => findElement(harness!.tree, (item) => item.type === Button && item.props.children === '이 위치로 시작')?.props.disabled
    click('이 위치로 시작'); await settle()
    expect(onSaved).toHaveBeenCalledOnce()
    expect(disabled()).toBe(true)
    next(); await settle()
    expect(disabled()).toBe(false)
  })

  it('쓰기 확인이 막히면 그 자리에서 안내(허용할 실행 파일 두 개)를 보이고 저장하지 않으며, 다른 위치를 고르면 확인 후 저장한다', async () => {
    api.probeFolder.mockRejectedValueOnce(blocked())
    const onSaved = await mountSetup()
    click('이 위치로 시작'); await settle()
    expect(bridge.setFolderSettings).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()
    expect(helps()).toEqual([{ message: WRITE_BLOCKED_WINDOWS, executables: ['C:\\Programs\\thebooth\\thebooth.exe', 'C:\\runtime\\python.exe'], logPath: '/logs/write-failures.log' }])
    click('프로젝트 폴더 위치 바꾸기'); await settle()
    expect(bridge.probeFolder).toHaveBeenLastCalledWith('/picked', {})
    expect(text(harness!.tree)).toContain('/picked')
    expect(helps()).toEqual([])
    click('이 위치로 시작'); await settle()
    expect(bridge.probeFolder).toHaveBeenCalledWith('/picked', { create: false })
    expect(bridge.setFolderSettings).toHaveBeenCalledWith({ projectFolder: '/picked', exportFolder: '/docs/thebooth/내보내기' })
    expect(onSaved).toHaveBeenCalledOnce()
  })

  it('위치 바꾸기로 고른 폴더가 막히면 값을 바꾸지 않는다', async () => {
    bridge.probeFolder.mockResolvedValueOnce({ ok: false, kind: 'write_blocked', message: WRITE_BLOCKED_WINDOWS })
    await mountSetup()
    click('내보내기 폴더 위치 바꾸기'); await settle()
    expect(text(harness!.tree)).not.toContain('/picked')
    expect(helps()).toHaveLength(1)
    expect(api.probeFolder).not.toHaveBeenCalled()
  })

  it('시작 화면은 폴더를 정하지 않았으면 폴더 정하기를, 정했으면 시작 화면을, 설정을 읽지 못하면 막지 않고 시작 화면을 보인다', async () => {
    const startApi = { ...api, recentProjects: async () => [], legacySongs: async () => [] } as unknown as Api
    const onFolderSetupChange = vi.fn()
    const render = () => StartScreen({ api: startApi, busy: false, onNew: () => {}, onOpenDialog: () => {}, onOpenPath: () => {}, onSettings: () => {}, onPrepare: () => {}, legacyDeferred: false, onDeferLegacy: () => {}, onOpenSong: () => {}, onMigratingChange: () => {}, onFolderSetupChange })
    harness = new HookHarness(render); await settle()
    const setup = findElement(harness.tree, (item) => item.type === FolderSetup)
    expect(setup?.props.state).toEqual(unset)
    expect(onFolderSetupChange).toHaveBeenLastCalledWith('setup')
    ;(setup!.props.onSaved as (state: FolderSettingsState) => void)({ ...unset, projectFolder: '/a', exportFolder: '/b' }); await settle()
    expect(findElement(harness.tree, (item) => item.type === FolderSetup)).toBeUndefined()
    expect(text(harness.tree)).toContain('최근 프로젝트')
    expect(onFolderSetupChange).toHaveBeenLastCalledWith(false)
    harness.unmount()
    bridge.getFolderSettings.mockResolvedValueOnce({ ...unset, projectFolder: '/a' })
    harness = new HookHarness(render); await settle()
    expect(findElement(harness.tree, (item) => item.type === FolderSetup)).toBeDefined()
    harness.unmount()
    bridge.getFolderSettings.mockRejectedValueOnce(new Error('IPC 실패'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    harness = new HookHarness(render); await settle()
    expect(findElement(harness.tree, (item) => item.type === FolderSetup)).toBeUndefined()
    expect(text(harness.tree)).toContain('최근 프로젝트')
    error.mockRestore()
  })

  it('시작 화면은 마운트 때는 알리지 않고 읽은 폴더 단계만 알리며, 사라지면 loading을 알린 뒤 늦게 온 저장으로는 알리지 않는다', async () => {
    const startApi = { ...api, recentProjects: async () => [], legacySongs: async () => [] } as unknown as Api
    const onFolderSetupChange = vi.fn()
    const render = () => StartScreen({ api: startApi, busy: false, onNew: () => {}, onOpenDialog: () => {}, onOpenPath: () => {}, onSettings: () => {}, onPrepare: () => {}, legacyDeferred: false, onDeferLegacy: () => {}, onOpenSong: () => {}, onMigratingChange: () => {}, onFolderSetupChange })
    harness = new HookHarness(render); await settle()
    expect(onFolderSetupChange.mock.calls).toEqual([['setup']])
    const onSaved = findElement(harness.tree, (item) => item.type === FolderSetup)!.props.onSaved as (state: FolderSettingsState) => void
    harness.unmount()
    expect(onFolderSetupChange).toHaveBeenLastCalledWith('loading')
    onFolderSetupChange.mockClear()
    onSaved({ ...unset, projectFolder: '/a', exportFolder: '/b' })
    expect(onFolderSetupChange).not.toHaveBeenCalled()
    harness = new HookHarness(render); await settle()
    expect(onFolderSetupChange.mock.calls).toEqual([['setup']])
    harness.unmount()
  })
})

describe('환경 설정의 폴더', () => {
  it('위치 바꾸기로 고른 폴더는 확인을 통과하면 바로 저장하고, 막히면 저장하지 않고 안내한다', async () => {
    const saved = { ...unset, projectFolder: '/docs/thebooth', exportFolder: '/docs/thebooth/내보내기' }
    bridge.getFolderSettings.mockResolvedValue(saved)
    harness = new HookHarness(() => FolderPreferences({ api: api as unknown as Api })); await settle()
    const form = () => findElement(harness!.tree, (item) => item.type === FolderSettingsForm)!
    expect(form().props.mode).toBe('settings')
    const onSaved = vi.fn()
    harness.unmount()
    harness = new HookHarness(() => FolderSettingsForm({ api: api as unknown as Api, state: saved, mode: 'settings', onSaved })); await settle()
    expect(text(harness.tree)).toContain('/docs/thebooth/내보내기')
    api.probeFolder.mockRejectedValueOnce(blocked())
    click('내보내기 폴더 위치 바꾸기'); await settle()
    expect(bridge.setFolderSettings).not.toHaveBeenCalled()
    expect(helps()).toHaveLength(1)
    click('내보내기 폴더 위치 바꾸기'); await settle()
    expect(bridge.setFolderSettings).toHaveBeenCalledWith({ exportFolder: '/picked' })
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ exportFolder: '/picked' }))
    expect(helps()).toEqual([])
    bridge.openFolder.mockResolvedValueOnce(null); bridge.probeFolder.mockClear()
    click('프로젝트 폴더 위치 바꾸기'); await settle()
    expect(bridge.probeFolder).not.toHaveBeenCalled()
  })
})

describe('내보내기 폴더', () => {
  const song = {
    id: 's', title: '곡', added_at: null, unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, job: null,
    background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' },
    has_lyrics_extra: false, export_defaults: null, last_job: null
  } as unknown as Song

  it('저장 폴더 선택은 쓰기 확인을 통과해야 바뀌고, 막히면 안내를 보인다', async () => {
    let form = initialExport(null)
    const onChange = vi.fn((next: typeof form | ((previous: typeof form) => typeof form)) => { form = typeof next === 'function' ? next(form) : next })
    const check = vi.fn(async (): Promise<WriteHelp | null> => ({ message: WRITE_BLOCKED_WINDOWS, executables: ['thebooth.exe', 'python.exe'] }))
    harness = new HookHarness(() => useInlineExportForm({ song, models: [], busy: false, onPrepare: () => {}, onExport: () => {}, value: form, onChange, checkFolder: check }))
    await settle()
    click('폴더 선택'); await settle()
    expect(check).toHaveBeenCalledWith('/picked')
    expect(form.output_dir).toBe('')
    expect(helps()).toHaveLength(1)
    check.mockResolvedValueOnce(null)
    click('폴더 선택'); await settle()
    expect(form).toMatchObject({ output_dir: '/picked', output_dir_picked: true })
    expect(helps()).toEqual([])
  })

  it('이 곡에서 폴더를 직접 고른 적이 없으면 설정한 내보내기 폴더로, 설정이 없으면 지난 폴더로 채우고, 직접 고른 폴더는 그대로 둔다', async () => {
    bridge.getFolderSettings.mockResolvedValue({ ...unset, exportFolder: '/exports' })
    const props = { models: [], busy: false, visible: true, error: null, job: { snapshot: null, error: null, connected: false } as never, snapshot: null, variants: [], onClose: () => {}, onPrepare: () => {}, onCancel: () => {}, onExport: async () => true }
    const outputDir = () => {
      return harness!.flush().then(() => findElement(harness!.tree, (item) => item.type === ExportForm)!.props.value as { output_dir: string })
    }
    harness = new HookHarness(() => ExportModal({ song, ...props })); await settle()
    expect((await outputDir()).output_dir).toBe('/exports')
    harness.unmount()
    const exported = { ...song, export_defaults: { output_dir: '/before' } } as unknown as Song
    harness = new HookHarness(() => ExportModal({ song: exported, ...props })); await settle()
    expect((await outputDir()).output_dir).toBe('/exports')
    harness.unmount()
    const picked = { ...song, export_defaults: { output_dir: '/before', output_dir_picked: true } } as unknown as Song
    harness = new HookHarness(() => ExportModal({ song: picked, ...props })); await settle()
    expect((await outputDir()).output_dir).toBe('/before')
    harness.unmount()
    bridge.getFolderSettings.mockResolvedValue({ ...unset })
    harness = new HookHarness(() => ExportModal({ song: exported, ...props })); await settle()
    expect((await outputDir()).output_dir).toBe('/before')
  })

  it('설정 폴더를 읽기 전에는 지난 폴더로 내보내지 못하게 비워 둔다', async () => {
    let finish!: (value: FolderSettingsState) => void
    bridge.getFolderSettings.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    const exported = { ...song, export_defaults: { output_dir: '/before' } } as unknown as Song
    harness = new HookHarness(() => ExportModal({ song: exported, models: [], busy: false, visible: true, error: null, job: { snapshot: null, error: null, connected: false } as never, snapshot: null, variants: [], onClose: () => {}, onPrepare: () => {}, onCancel: () => {}, onExport: async () => true })); await settle()
    const outputDir = () => (findElement(harness!.tree, (item) => item.type === ExportForm)!.props.value as { output_dir: string }).output_dir
    expect(outputDir()).toBe('')
    finish({ ...unset, exportFolder: '/exports' }); await settle()
    expect(outputDir()).toBe('/exports')
  })

  it('직접 고른 폴더는 골랐다고 표시해 내보내고, 설정 폴더를 고르면 다시 설정을 따르게 한다', async () => {
    bridge.getFolderSettings.mockResolvedValue({ ...unset, exportFolder: '/exports' })
    const onExport = vi.fn(async () => true)
    harness = new HookHarness(() => ExportModal({ song, models: [], busy: false, visible: true, error: null, job: { snapshot: null, error: null, connected: false } as never, snapshot: null, variants: [], onClose: () => {}, onPrepare: () => {}, onCancel: () => {}, onExport })); await settle()
    const form = () => findElement(harness!.tree, (item) => item.type === ExportForm)!
    const submit = async (patch: object) => {
      (form().props.onExport as (value: unknown) => void)({ ...form().props.value as object, ...patch }); await settle()
    }
    await submit({ output_dir: '/picked', output_dir_picked: true })
    expect(onExport).toHaveBeenLastCalledWith(expect.objectContaining({ output_dir: '/picked', output_dir_picked: true }))
    click('새로 내보내기', findElement(harness.tree, (item) => item.props.title === '내보내기')!.props.footer as ReactNode); await settle()
    await submit({ output_dir: '/exports', output_dir_picked: true })
    expect(onExport).toHaveBeenLastCalledWith(expect.objectContaining({ output_dir: '/exports', output_dir_picked: false }))
  })

  it('내보내기 직전 확인이 막힌 뒤 [폴더 선택]으로 다시 고르면 모달 안내를 지우고, 새 폴더도 막히면 폴더 줄 안내 하나만 보인다', async () => {
    const onExport = vi.fn(async () => true)
    const exported = { ...song, export_defaults: { output_dir: '/before' } } as unknown as Song
    const props = { models: [], busy: false, visible: true, error: null, job: { snapshot: null, error: null, connected: false } as never, snapshot: null, variants: [], onClose: () => {}, onPrepare: () => {}, onCancel: () => {}, onExport, api: api as unknown as Api }
    harness = new HookHarness(() => ExportModal({ song: exported, ...props })); await settle()
    const form = () => findElement(harness!.tree, (item) => item.type === ExportForm)!
    api.probeFolder.mockRejectedValueOnce(blocked())
    ;(form().props.onExport as (value: unknown) => void)(form().props.value); await settle()
    expect(helps()).toHaveLength(1)
    const choose = form().props.checkFolder as (path: string) => Promise<WriteHelp | null>
    api.probeFolder.mockRejectedValueOnce(blocked())
    const result = choose('/picked')
    await settle()
    expect(helps()).toEqual([])
    expect(await result).toEqual(expect.objectContaining({ message: WRITE_BLOCKED_WINDOWS }))
    expect(onExport).not.toHaveBeenCalled()
  })

  it('곡에 저장된 폴더처럼 이번에 고르지 않은 폴더는 내보내기 직전에 한 번 확인하고, 막히면 내보내지 않고 안내한다', async () => {
    const onExport = vi.fn(async () => true)
    const exported = { ...song, export_defaults: { output_dir: '/before' } } as unknown as Song
    const props = { models: [], busy: false, visible: true, error: null, job: { snapshot: null, error: null, connected: false } as never, snapshot: null, variants: [], onClose: () => {}, onPrepare: () => {}, onCancel: () => {}, onExport, api: api as unknown as Api }
    harness = new HookHarness(() => ExportModal({ song: exported, ...props })); await settle()
    const form = () => findElement(harness!.tree, (item) => item.type === ExportForm)!
    const submit = async () => { (form().props.onExport as (value: unknown) => void)(form().props.value); await settle() }
    api.probeFolder.mockRejectedValueOnce(blocked())
    await submit()
    expect(bridge.probeFolder).toHaveBeenCalledWith('/before', {})
    expect(onExport).not.toHaveBeenCalled()
    expect(helps()).toHaveLength(1)
    await submit()
    expect(onExport).toHaveBeenCalledOnce()
    expect(helps()).toEqual([])
    bridge.probeFolder.mockClear()
    const footer = () => findElement(harness!.tree, (item) => item.props.title === '내보내기')!.props.footer as ReactNode
    click('새로 내보내기', footer()); await settle()
    await submit()
    expect(bridge.probeFolder).not.toHaveBeenCalled()
    expect(onExport).toHaveBeenCalledTimes(2)
  })
})
