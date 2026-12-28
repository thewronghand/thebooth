import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError, type Api, type Song } from '@/lib/api'
import { WRITE_BLOCKED_WINDOWS, type FolderCheck } from '@shared/writeAccess'
import { HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const notice = vi.hoisted(() => vi.fn())
vi.mock('@/components/notice', () => ({ showNotice: notice }))
import { projectFolderOf, projectStatus, useProjectSave, type ProjectHandle } from '@/features/editor/projectSave'
import { songOf, songSource } from './fixtures'

const base: Song = songOf({ id: 'song', title: '곡', artist: '가수', unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, job: null, background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null })
const saved = (path: string): Song => ({ ...base, project_state: { id: 'p', path, dirty: false } })
const bridge = {
  platform: 'win32' as string,
  saveProjectDialog: vi.fn(async (): Promise<string | null> => '/docs/고른.booth'),
  addRecentProject: vi.fn(async () => {}),
  probeFolder: vi.fn(async (): Promise<FolderCheck> => ({ ok: true })),
  getFolderSettings: vi.fn(async () => ({ appExecutable: 'C:\\Programs\\thebooth\\thebooth.exe' }))
}
let harness: HookHarness | undefined
let saveProject: ReturnType<typeof vi.fn>
let probeFolder: ReturnType<typeof vi.fn>
let setSong: Mock<(song: Song) => void>
beforeEach(() => {
  notice.mockClear(); bridge.saveProjectDialog.mockClear(); bridge.addRecentProject.mockClear(); bridge.probeFolder.mockClear()
  bridge.platform = 'win32'
  saveProject = vi.fn(async (_id: string, path: string) => saved(path)); setSong = vi.fn()
  probeFolder = vi.fn(async () => ({ ok: true, executable: 'C:\\runtime\\python.exe' }))
  vi.stubGlobal('window', { thebooth: bridge })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

async function mount(song: Song): Promise<ProjectHandle> {
  let handle!: ProjectHandle
  harness = new HookHarness(() => { handle = useProjectSave({ saveProject, probeFolder } as unknown as Api, song, setSong); return null })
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

  it('대화상자로 고른 폴더는 메인·사이드카 양쪽으로 쓰기를 확인한 뒤 저장한다(저장한 경로에 다시 저장할 때는 확인하지 않는다)', async () => {
    const handle = await mount({ ...base, project_state: { id: null, path: null, dirty: true } })
    await expect(handle.save()).resolves.toBe(true)
    expect(bridge.probeFolder).toHaveBeenCalledWith('/docs', {})
    expect(probeFolder).toHaveBeenCalledWith('/docs')
    harness!.unmount(); bridge.probeFolder.mockClear()
    const again = await mount({ ...base, project_state: { id: 'p', path: '/docs/곡.booth', dirty: true } })
    await again.save()
    expect(bridge.probeFolder).not.toHaveBeenCalled()
  })

  it('고른 폴더의 사이드카 쓰기 확인이 막히면 저장하지 않고 랜섬웨어 방지 안내와 허용할 실행 파일 이름을 띄운다', async () => {
    probeFolder.mockRejectedValueOnce(new ApiError(400, WRITE_BLOCKED_WINDOWS, [], { error: WRITE_BLOCKED_WINDOWS, code: 'write_blocked', executable: 'C:\\runtime\\cpython-3.12\\python.exe' }))
    const prepare = vi.fn(async () => [])
    const handle = await mount({ ...base, project_state: { id: null, path: null, dirty: true } })
    await expect(handle.save({ prepare })).resolves.toBe(false)
    expect(saveProject).not.toHaveBeenCalled()
    expect(prepare).not.toHaveBeenCalled()
    expect(notice).toHaveBeenCalledWith(`${WRITE_BLOCKED_WINDOWS} 허용할 실행 파일: thebooth.exe, python.exe`, 'danger')
  })

  it('메인 쓰기 확인이 막혀도 저장하지 않는다(macOS는 실행 파일 안내 없이 권한 문구만)', async () => {
    bridge.platform = 'darwin'
    bridge.probeFolder.mockResolvedValueOnce({ ok: false, kind: 'write_blocked', message: '이 폴더에 쓸 권한이 없어요.' })
    const handle = await mount({ ...base, project_state: { id: null, path: null, dirty: true } })
    await expect(handle.save()).resolves.toBe(false)
    expect(probeFolder).not.toHaveBeenCalled()
    expect(saveProject).not.toHaveBeenCalled()
    expect(notice).toHaveBeenCalledWith('이 폴더에 쓸 권한이 없어요.', 'danger')
  })

  it('저장이 write_blocked로 실패하면 원문 대신 안내 문구를 띄운다', async () => {
    saveProject.mockRejectedValueOnce(new ApiError(400, WRITE_BLOCKED_WINDOWS, [], { error: WRITE_BLOCKED_WINDOWS, code: 'write_blocked', executable: null }))
    const handle = await mount({ ...base, project_state: { id: 'p', path: '/docs/곡.booth', dirty: true } })
    await expect(handle.save()).resolves.toBe(false)
    expect(notice).toHaveBeenCalledWith(`${WRITE_BLOCKED_WINDOWS} 허용할 실행 파일: thebooth.exe, python.exe (thebooth 런타임)`, 'danger')
  })

  it('작업이 도는 중이어도 프런트에서 막지 않고 저장을 요청한다', async () => {
    const handle = await mount({ ...base, job: { job_id: 'j', kind: 'make', status: 'running' }, project_state: { id: 'p', path: '/docs/곡.booth', dirty: true } })
    await expect(handle.save()).resolves.toBe(true)
    expect(saveProject).toHaveBeenCalledOnce()
  })
})

describe('저장 위치의 폴더', () => {
  it('일반 경로는 상위 폴더, 드라이브 루트·/ 에 저장하면 루트 자체(절대 경로)를 돌려준다', () => {
    expect(projectFolderOf('/Users/me/노래.booth')).toBe('/Users/me')
    expect(projectFolderOf('C:\\Users\\me\\노래.booth')).toBe('C:\\Users\\me')
    expect(projectFolderOf('/노래.booth')).toBe('/')
    expect(projectFolderOf('C:\\노래.booth')).toBe('C:\\')
    expect(projectFolderOf('D:/노래.booth')).toBe('D:/')
    expect(projectFolderOf('노래.booth')).toBe('')
  })
})
