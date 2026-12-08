import { describe, expect, it } from 'vitest'
import { ApiError, errorMessage, type Model } from '@/lib/api'
import { initialJobEventsState } from '@/lib/jobEvents'
import { canPullModel, downloadProgressLabel, formatSize, licenseLabel, licenseLink, modelDisplayState, modelSections, purposeLabel, supportedModels } from '@/features/prepare/modelDisplay'
import { snapshot } from './fixtures'
import { runtimeDisplay, runtimeDownloadNotice, variantLabel, variantName } from '@/features/prepare/runtimeDisplay'
import { appScreen, appView, canRebuildRuntime, windowLayoutOf } from '@/features/prepare/appView'
import { runtimeVariantChoices } from '@shared/ipc'

const model: Model = {
  id: 'model', arch: 'test', purpose: 'vocal-separation', description: '설명', details: null,
  license: 'MIT', size: 84_025_461, installed: false, supported: true
}

describe('준비 화면 표시', () => {
  it('실행 환경이 준비되지 않으면(첫 실행·재구성·실패) 실행 환경 준비 화면만 표시한다', () => {
    const checking = { status: 'checking' as const, startedAt: 1 }
    expect(appView(checking)).toEqual({ showRuntime: true, showEngine: false, showSongs: false })
    expect(appView({ status: 'failed', message: '오류', logs: [] })).toEqual({ showRuntime: true, showEngine: false, showSongs: false })
  })
  it('준비된 환경은 시작 화면을 보이고(환경 설정은 모달), 처리 엔진 오류면 다시 구성할 수 있다', () => {
    const ready = { status: 'ready' as const, variant: 'default' as const }
    const failure = { status: 'failed' as const, message: '오류', stderrTail: [] }
    const exited = { status: 'exited' as const, code: 1, signal: null, stderrTail: [] }
    expect(appView(ready)).toEqual({ showRuntime: false, showEngine: true, showSongs: true })
    expect(canRebuildRuntime(ready, failure)).toBe(true)
    expect(canRebuildRuntime(ready, exited)).toBe(true)
    expect(canRebuildRuntime({ status: 'ready', variant: 'development' }, failure)).toBe(false)
    expect(canRebuildRuntime({ status: 'checking', startedAt: 1 }, failure)).toBe(false)
    expect(canRebuildRuntime(ready, { status: 'starting' })).toBe(false)
  })
  it('실행 환경 상태에 맞는 진행 안내와 버튼을 표시한다', () => {
    expect(runtimeDisplay({ status: 'checking', startedAt: 1 }).action).toBe('cancel')
    expect(runtimeDownloadNotice({ status: 'checking', startedAt: 1 })).toBeNull()
    expect(runtimeDownloadNotice({ status: 'ready', variant: 'default' })).toBeNull()
    expect(runtimeDownloadNotice({ status: 'syncing', startedAt: 1, stage: 'copying', variant: 'cpu', reason: 'initial', logs: [] })).toContain('수백 MB')
    expect(runtimeDownloadNotice({ status: 'syncing', startedAt: 1, stage: 'installing', variant: 'cpu', reason: 'update', logs: [] })).toBe('앱이 바뀌어 실행 환경을 다시 맞추고 있습니다.')
    expect(runtimeDownloadNotice({ status: 'syncing', startedAt: 1, stage: 'resetting', variant: 'cpu', reason: 'rebuild', logs: [] })).toBe('실행 환경을 다시 구성하고 있습니다.')
    expect(runtimeDisplay({ status: 'syncing', startedAt: 1, stage: 'resetting', variant: 'cpu', reason: 'rebuild', logs: [] }).message).toContain('정리')
    expect(runtimeDisplay({ status: 'syncing', startedAt: 1, stage: 'copying', variant: 'cpu', reason: 'initial', logs: [] }).message).toContain('앱 파일')
    expect(runtimeDisplay({ status: 'syncing', startedAt: 1, stage: 'installing', variant: 'cpu', reason: 'update', logs: [] }).message).toContain('Python')
    expect(runtimeDisplay({ status: 'ready', variant: 'default' }).action).toBeNull()
    expect(runtimeDisplay({ status: 'failed', message: '오류', logs: [] })).toEqual({ message: '오류', action: 'retry' })
    expect(runtimeDisplay({ status: 'cancelled' }).action).toBe('retry')
    expect(variantLabel('cpu')).toContain('CPU')
    expect(variantLabel('cu132')).toContain('CUDA 13.2')
    expect(variantLabel('default')).toContain('MPS')
    expect(variantLabel('development')).toContain('개발')
    expect(variantName('cu132')).toBe('NVIDIA GPU (CUDA 13.2)')
    expect(variantName('cpu')).toBe('CPU')
  })
  it('고를 수 있는 실행 환경은 지금 구성 로직이 지원하는 것만이다', () => {
    expect(runtimeVariantChoices('win32')).toEqual(['cu132', 'cpu'])
    expect(runtimeVariantChoices('darwin')).toEqual(['default'])
  })
  it('모델을 유형별 섹션으로 나누고 모르는 유형은 맨 뒤에 둔다', () => {
    const items = [{ ...model, id: 'f', purpose: 'tool' }, { ...model, id: 'x', purpose: 'other' }, { ...model, id: 'a' }, { ...model, id: 'w', purpose: 'lyrics-alignment' }, { ...model, id: 'b' }]
    expect(modelSections(items).map((section) => [section.label, section.models.map((item) => item.id)])).toEqual([
      ['보컬 분리', ['a', 'b']], ['가사 정렬', ['w']], ['도구', ['f']], ['other', ['x']]
    ])
  })
  it('라이선스는 짧은 이름만 보이고 http(s) 페이지만 링크한다', () => {
    expect(licenseLabel({ ...model, license_name: 'MIT' })).toBe('License – MIT')
    expect(licenseLabel({ ...model, license_name: null })).toBe('License – 명시 없음')
    expect(licenseLabel(model)).toBe('License – 명시 없음')
    expect(licenseLink({ ...model, license_name: 'MIT', license_url: 'https://example.com/LICENSE' })).toBe('https://example.com/LICENSE')
    expect(licenseLink({ ...model, license_name: 'MIT', license_url: 'file:///etc/passwd' })).toBeNull()
    expect(licenseLink({ ...model, license_name: 'MIT', license_url: 'http://example.com/LICENSE' })).toBeNull()
    expect(licenseLink({ ...model, license_name: null, license_url: 'https://example.com' })).toBeNull()
  })
  it('플랫폼에 맞는 ffmpeg만 표시한다', () => {
    const mac = { ...model, id: 'ffmpeg-macos-arm64', arch: 'ffmpeg' }
    const win = { ...model, id: 'ffmpeg-windows-x64', arch: 'ffmpeg' }
    expect(supportedModels([mac, { ...win, supported: false }]).map((item) => item.id)).toEqual([mac.id])
    expect(supportedModels([{ ...mac, supported: false }, win]).map((item) => item.id)).toEqual([win.id])
  })
  it('README와 같은 십진 단위로 크기를 표시한다', () => {
    expect(formatSize(84_025_461)).toBe('84MB')
    expect(formatSize(913_106_900)).toBe('913MB')
    expect(formatSize(28_395_699)).toBe('28.4MB')
    expect(formatSize(1_719_139_254)).toBe('1.7GB')
    expect(formatSize(3_087_371_615)).toBe('3.09GB')
  })
  it('용도는 알려진 값만 한국어로 바꾸고 나머지는 유지한다', () => {
    expect(purposeLabel('vocal-separation')).toBe('보컬 분리')
    expect(purposeLabel('pitch-extraction')).toBe('음높이 추출')
    expect(purposeLabel('lyrics-alignment')).toBe('가사 정렬')
    expect(purposeLabel('tool')).toBe('도구')
    expect(purposeLabel('toString')).toBe('toString')
  })
  it('모델과 작업 상태에 맞는 표시를 고른다', () => {
    expect(modelDisplayState({ ...model, installed: true }, undefined, initialJobEventsState, false)).toBe('installed')
    expect(modelDisplayState(model, undefined, initialJobEventsState, false)).toBe('available')
    expect(modelDisplayState(model, undefined, initialJobEventsState, true)).toBe('requesting')
    expect(modelDisplayState(model, 'job-1', initialJobEventsState, false)).toBe('connecting')
    for (const status of ['queued', 'running', 'failed', 'cancelled', 'done'] as const) {
      expect(modelDisplayState(model, 'job-1', { ...initialJobEventsState, snapshot: snapshot({ status }) }, false)).toBe(status)
    }
    expect(modelDisplayState({ ...model, installed: true }, 'job-1', { ...initialJobEventsState, snapshot: snapshot({ status: 'done' }) }, false)).toBe('installed')
    expect(modelDisplayState(model, 'job-1', { ...initialJobEventsState, error: '오류' }, false)).toBe('connection-error')
  })
  it('API 오류의 원래 메시지를 유지한다', () => {
    expect(errorMessage(new ApiError(400, '원래 오류 문구'), '기본 안내')).toBe('원래 오류 문구')
  })
  it('연결 오류와 확인 후 미설치 상태에서 다시 받기를 허용한다', () => {
    expect(canPullModel('connection-error', 'job-1', null, 1)).toBe(true)
    expect(canPullModel('done', 'job-1', null, 1)).toBe(false)
    expect(canPullModel('done', 'job-1', { jobId: 'job-1', revision: 1 }, 1)).toBe(false)
    expect(canPullModel('done', 'job-1', { jobId: 'job-1', revision: 1 }, 2)).toBe(true)
    expect(downloadProgressLabel(0)).toBe('0%')
    expect(downloadProgressLabel(1)).toBe('확인하는 중…')
    expect(downloadProgressLabel(null)).toBe('진행률 확인 중…')
  })
})

describe('창 배치', () => {
  const ready = { status: 'ready' as const, variant: 'default' as const }
  const checking = { status: 'checking' as const, startedAt: 1 }
  const syncing = { status: 'syncing' as const, startedAt: 1, stage: 'installing' as const, variant: 'default' as const, reason: 'initial' as const, logs: [] }
  const engine = { status: 'ready' as const, baseUrl: 'http://127.0.0.1:1', token: 't' }
  const starting = { status: 'starting' as const }
  const failed = { status: 'failed' as const, message: '오류', stderrTail: [] }

  it('프로젝트가 열려 있으면 실행 환경·엔진 상태와 상관없이 편집 화면이다', () => {
    expect(appScreen(syncing, starting, true)).toBe('editor')
    expect(windowLayoutOf('editor', syncing, starting, { folderGate: false, foldersDecided: false, revealed: false, settingsOpen: false })).toBe('editor')
  })

  it('확인 중·엔진 시작 중은 스플래시, 설치·실패는 작은 준비 창이다', () => {
    expect(windowLayoutOf(appScreen(checking, starting, false), checking, starting, { folderGate: false, foldersDecided: false, revealed: false, settingsOpen: false })).toBe('splash')
    expect(windowLayoutOf(appScreen(ready, starting, false), ready, starting, { folderGate: false, foldersDecided: false, revealed: false, settingsOpen: false })).toBe('splash')
    expect(windowLayoutOf(appScreen(syncing, starting, false), syncing, starting, { folderGate: false, foldersDecided: false, revealed: false, settingsOpen: false })).toBe('setup')
    expect(windowLayoutOf(appScreen(ready, failed, false), ready, failed, { folderGate: false, foldersDecided: false, revealed: false, settingsOpen: false })).toBe('setup')
    expect(windowLayoutOf(appScreen({ status: 'cancelled' }, starting, false), { status: 'cancelled' }, starting, { folderGate: false, foldersDecided: false, revealed: false, settingsOpen: false })).toBe('setup')
  })

  it('엔진이 준비되면 시작 화면이고, 폴더 설정을 읽는 동안은 스플래시로 둔다', () => {
    expect(appScreen(ready, engine, false)).toBe('start')
    expect(windowLayoutOf('start', ready, engine, { folderGate: 'loading', foldersDecided: false, revealed: false, settingsOpen: false })).toBe('splash')
    expect(windowLayoutOf('start', ready, engine, { folderGate: false, foldersDecided: false, revealed: false, settingsOpen: false })).toBe('start')
  })

  it('저장 폴더를 아직 정하지 않았으면 시작 화면 대신 작은 폴더 창이다', () => {
    expect(windowLayoutOf('start', ready, engine, { folderGate: 'setup', foldersDecided: false, revealed: false, settingsOpen: false })).toBe('folders')
    expect(windowLayoutOf('start', ready, engine, { folderGate: 'setup', foldersDecided: false, revealed: true, settingsOpen: false })).toBe('folders')
  })

  it('이미 창을 띄운 뒤(편집 화면에서 돌아올 때)에는 폴더 설정을 읽는 중이어도 바로 시작 화면 크기로 줄인다', () => {
    expect(windowLayoutOf('start', ready, engine, { folderGate: 'loading', foldersDecided: true, revealed: true, settingsOpen: false })).toBe('start')
  })

  it('첫 실행처럼 폴더를 정했는지 아직 모르면, 작은 준비 창을 띄운 뒤라도 폴더 설정을 읽는 동안 창을 그대로 둔다', () => {
    expect(windowLayoutOf('start', ready, engine, { folderGate: 'loading', foldersDecided: false, revealed: true, settingsOpen: false })).toBe('splash')
  })

  it('작은 준비 창에서 환경 설정을 열면 모달이 들어가도록 시작 화면 크기로 키운다', () => {
    expect(windowLayoutOf(appScreen(ready, failed, false), ready, failed, { folderGate: false, foldersDecided: false, revealed: true, settingsOpen: true })).toBe('start')
  })
})
