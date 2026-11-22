import { describe, expect, it } from 'vitest'
import { defaultTitle, initialSetup } from '@/features/songs/songSetup'

describe('곡 추가와 만들기 설정', () => {
  it('파일 이름을 기본 제목으로 사용한다', () => {
    expect(defaultTitle('/tmp/음원.wav')).toBe('음원')
    expect(defaultTitle('C:\\음원\\이름.mp3')).toBe('이름')
    expect(initialSetup(null, '/tmp/음원.wav')).toMatchObject({ title: '음원', modelId: 'htdemucs', pitchExtractor: 'fcpe' })
  })
})
