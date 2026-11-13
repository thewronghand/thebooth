import { describe, expect, it } from 'vitest'
import { ApiError, errorMessage, type Model } from '@/lib/api'
import { initialJobEventsState } from '@/lib/jobEvents'
import { canPullModel, downloadProgressLabel, formatSize, modelDisplayState, purposeLabel, supportedModels } from '@/features/prepare/modelDisplay'
import { snapshot } from './fixtures'
import { runtimeDisplay, runtimeDownloadNotice, variantLabel } from '@/features/prepare/runtimeDisplay'
import { appView, canRebuildRuntime, INITIAL_TAB } from '@/features/prepare/appView'

const model: Model = {
  id: 'model', arch: 'test', purpose: 'vocal-separation', description: '설명',
  license: 'MIT', size: 84_025_461, installed: false, supported: true
}

describe('준비 화면 표시', () => {
  it('준비되지 않은 환경은 준비 탭으로 열고 만들기에는 안내만 보인다', () => {
    const checking = { status: 'checking' as const, startedAt: 1 }
    expect(INITIAL_TAB).toBe('prepare')
    expect(appView(checking, INITIAL_TAB)).toEqual({ showRuntime: true, showEngine: false, showPrepare: false, showMake: false, showMakeHelp: false })
    expect(appView(checking, 'make')).toEqual({ showRuntime: false, showEngine: false, showPrepare: false, showMake: false, showMakeHelp: true })
  })
  it('준비된 환경은 두 탭에 엔진 상태를 표시하고 패키징 엔진 오류에서만 재구성을 허용한다', () => {
    const ready = { status: 'ready' as const, variant: 'default' as const }
    const failure = { status: 'failed' as const, message: '오류', stderrTail: [] }
    const exited = { status: 'exited' as const, code: 1, signal: null, stderrTail: [] }
    expect(appView(ready, 'prepare')).toMatchObject({ showEngine: true, showPrepare: true, showMake: false })
    expect(appView(ready, 'make')).toMatchObject({ showEngine: true, showPrepare: false, showMake: true, showMakeHelp: false })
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
