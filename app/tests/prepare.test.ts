import { describe, expect, it } from 'vitest'
import { ApiError, errorMessage, type Model } from '@/lib/api'
import { initialJobEventsState } from '@/lib/jobEvents'
import { canPullModel, downloadProgressLabel, formatSize, modelDisplayState, purposeLabel } from '@/features/prepare/modelDisplay'
import { snapshot } from './fixtures'

const model: Model = {
  id: 'model', arch: 'test', purpose: 'vocal-separation', description: '설명',
  license: 'MIT', size: 84_025_461, installed: false, supported: true
}

describe('준비 화면 표시', () => {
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
    expect(modelDisplayState({ ...model, supported: false }, 'job-1', initialJobEventsState, false)).toBe('unsupported')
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
