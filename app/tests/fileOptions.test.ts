import { describe, expect, it } from 'vitest'
import { isOpenFileOptions } from '@main/fileOptions'

describe('파일 대화상자 IPC 옵션', () => {
  const valid = { title: '파일 선택', filters: [{ name: '파일', extensions: ['wav', 'mp3'] }] }
  it('정상 선택 옵션을 허용한다', () => {
    expect(isOpenFileOptions(valid)).toBe(true)
  })
  it('잘못된 제목 또는 필터를 거부한다', () => {
    expect(isOpenFileOptions(null)).toBe(false)
    expect(isOpenFileOptions({ ...valid, title: 42 })).toBe(false)
    expect(isOpenFileOptions({ ...valid, filters: [{ name: 'x', extensions: [1] }] })).toBe(false)
  })
})
