import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api, type Song } from '@/lib/api'
import { HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const notice = vi.hoisted(() => vi.fn())
vi.mock('@/components/notice', () => ({ showNotice: notice }))
import { projectStatus, useProjectSave, type ProjectHandle } from '@/features/editor/projectSave'

const base: Song = { id: 'song', title: '곡', artist: '가수', added_at: null, unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, job: null, background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null }
const saved = (path: string): Song => ({ ...base, project_state: { id: 'p', path, dirty: false } })
const bridge = {
  saveProjectDialog: vi.fn(async (): Promise<string | null> => '/docs/고른.booth'),
  addRecentProject: vi.fn(async () => {})
}
let harness: HookHarness | undefined
let saveProject: ReturnType<typeof vi.fn>
let setSong: ReturnType<typeof vi.fn>
beforeEach(() => {
  notice.mockClear(); bridge.saveProjectDialog.mockClear(); bridge.addRecentProject.mockClear()
  saveProject = vi.fn(async (_id: string, path: string) => saved(path)); setSong = vi.fn()
  vi.stubGlobal('window', { thebooth: bridge })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

async function mount(song: Song): Promise<ProjectHandle> {
  let handle!: ProjectHandle
  harness = new HookHarness(() => { handle = useProjectSave({ saveProject } as unknown as Api, song, setSong); return null })
  await harness.flush()
  return handle
}

describe('프로젝트 저장 상태', () => {
  it('곡 상세의 project_state를 따르고, 음원도 경로도 없는 빈 새 프로젝트와 상태 없는 응답은 dirty가 아니다', () => {
    expect(projectStatus({ ...base, project_state: { id: 'p', path: '/a.booth', dirty: true } })).toEqual({ path: '/a.booth', title: '곡', dirty: true })
    expect(projectStatus({ ...base, project_state: { id: null, path: null, dirty: true } }).dirty).toBe(true)
    expect(projectStatus({ ...base, source: null, project_state: { id: null, path: null, dirty: true } }).dirty).toBe(false)
    expect(projectStatus({ ...base, source: null, project_state: { id: 'p', path: '/a.booth', dirty: true } }).dirty).toBe(true)
    expect(projectStatus(base)).toEqual({ path: null, title: '곡', dirty: false })
  })
})

describe('프로젝트 저장', () => {
  it('저장한 경로가 있으면 대화상자 없이 그 경로에 저장하고 응답으로 상태를 바꾼 뒤 최근 항목에 등록한다', async () => {
    const handle = await mount({ ...base, project_state: { id: 'p', path: '/docs/곡.booth', dirty: true } })
    await expect(handle.save()).resolves.toBe(true)
    expect(bridge.saveProjectDialog).not.toHaveBeenCalled()
    expect(saveProject).toHaveBeenCalledWith('song', '/docs/곡.booth')
    expect(setSong).toHaveBeenCalledWith(saved('/docs/곡.booth'))
    expect(bridge.addRecentProject).toHaveBeenCalledWith('/docs/곡.booth')
    expect(notice).not.toHaveBeenCalled()
  })

  it('경로가 없으면 "<제목> - <가수>" 이름으로 저장 대화상자를 띄우고, 가수가 없으면 제목만 쓴다', async () => {
    let handle = await mount({ ...base, project_state: { id: null, path: null, dirty: true } })
    await expect(handle.save()).resolves.toBe(true)
    expect(bridge.saveProjectDialog).toHaveBeenCalledWith({ defaultName: '곡 - 가수' })
    expect(saveProject).toHaveBeenCalledWith('song', '/docs/고른.booth')
    harness!.unmount()
    handle = await mount({ ...base, artist: null, project_state: { id: null, path: null, dirty: true } })
    await handle.save()
    expect(bridge.saveProjectDialog).toHaveBeenLastCalledWith({ defaultName: '곡' })
  })

  it('다른 이름으로 저장은 경로가 있어도 대화상자를 띄워 새 경로에 저장한다', async () => {
    const handle = await mount({ ...base, project_state: { id: 'p', path: '/docs/곡.booth', dirty: false } })
    await expect(handle.save({ as: true })).resolves.toBe(true)
    expect(bridge.saveProjectDialog).toHaveBeenCalledOnce()
    expect(saveProject).toHaveBeenCalledWith('song', '/docs/고른.booth')
    expect(setSong).toHaveBeenCalledWith(saved('/docs/고른.booth'))
    expect(bridge.addRecentProject).toHaveBeenCalledWith('/docs/고른.booth')
  })

  it('대화상자를 취소하면 반영(prepare)도 저장도 하지 않고 false', async () => {
    bridge.saveProjectDialog.mockResolvedValueOnce(null)
    const prepare = vi.fn(async () => [])
    const handle = await mount({ ...base, project_state: { id: null, path: null, dirty: true } })
    await expect(handle.save({ prepare })).resolves.toBe(false)
    expect(prepare).not.toHaveBeenCalled()
    expect(saveProject).not.toHaveBeenCalled()
    expect(handle.saving()).toBe(false)
  })

  it('실패하면 오류를 안내하고 상태를 바꾸지 않는다', async () => {
    saveProject.mockRejectedValueOnce(new ApiError(400, '저장할 폴더가 없습니다.'))
    const handle = await mount({ ...base, project_state: { id: 'p', path: '/gone/곡.booth', dirty: true } })
    await expect(handle.save()).resolves.toBe(false)
    expect(notice).toHaveBeenCalledWith('저장할 폴더가 없습니다.', 'danger')
    expect(setSong).not.toHaveBeenCalled()
    expect(bridge.addRecentProject).not.toHaveBeenCalled()
  })

  it('저장 중에 다시 요청하면 무시한다', async () => {
    let finish!: (value: Song) => void
    saveProject.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const handle = await mount({ ...base, project_state: { id: 'p', path: '/docs/곡.booth', dirty: true } })
    const first = handle.save()
    await Promise.resolve()
    expect(handle.saving()).toBe(true)
    await expect(handle.save()).resolves.toBe(false)
    finish(saved('/docs/곡.booth'))
    await expect(first).resolves.toBe(true)
    expect(saveProject).toHaveBeenCalledOnce()
    expect(handle.saving()).toBe(false)
  })

  it('위치를 정한 뒤 저장 직전에 prepare를 부르고, 반영하지 못한 안내가 있으면 저장 후 알린다', async () => {
    const order: string[] = []
    bridge.saveProjectDialog.mockImplementationOnce(async () => { order.push('dialog'); return '/docs/고른.booth' })
    saveProject.mockImplementationOnce(async (_id: string, path: string) => { order.push('save'); return saved(path) })
    const prepare = vi.fn(async () => { order.push('prepare'); return ['타이밍 안내'] })
    const handle = await mount({ ...base, project_state: { id: null, path: null, dirty: true } })
    await expect(handle.save({ prepare })).resolves.toBe(true)
    expect(order).toEqual(['dialog', 'prepare', 'save'])
    expect(notice).toHaveBeenCalledWith('타이밍 안내')
  })

  it('작업이 도는 중이어도 프런트에서 막지 않고 저장을 요청한다', async () => {
    const handle = await mount({ ...base, job: { job_id: 'j', kind: 'make', status: 'running' }, project_state: { id: 'p', path: '/docs/곡.booth', dirty: true } })
    await expect(handle.save()).resolves.toBe(true)
    expect(saveProject).toHaveBeenCalledOnce()
  })
})
