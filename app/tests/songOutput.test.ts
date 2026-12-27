import { describe, expect, it } from 'vitest'
import { outputGroups, outputPathParts, progressMessage, revealLabel } from '@/features/songs/songOutput'
import type { ExportResult } from '@/lib/api'
import { snapshot } from './fixtures'

describe('작업 결과 표시', () => {
  it('완료된 내보내기는 변형별 파일 이름과 폴더로 분리한다', () => {
    const result: ExportResult = { variants: [
      { label: '원키', paths: { mp3: '/tmp/out/곡 - 원키.mp3', ass: '/tmp/out/곡 - 원키.ass', mp4: '/tmp/out/곡 - 원키.mp4' } },
      { label: '여→남 -5', paths: { mp3: '/tmp/out/곡 - 여→남 -5.mp3' } }
    ] }
    const groups = outputGroups(snapshot({ status: 'done', kind: 'export', result }), [])
    expect(groups.map((group) => group.label)).toEqual(['원키', '여→남 -5'])
    expect(groups[0].paths).toHaveLength(3)
    expect(outputPathParts(groups[0].paths[0])).toEqual({ folder: '/tmp/out', name: '곡 - 원키.mp3' })
    expect(outputPathParts('C:\\저장\\곡.mp4')).toEqual({ folder: 'C:\\저장', name: '곡.mp4' })
    expect(outputPathParts('C:\\곡.mp4')).toEqual({ folder: 'C:\\', name: '곡.mp4' })
    expect(outputPathParts('/곡.mp4')).toEqual({ folder: '/', name: '곡.mp4' })
  })
  it('실패와 취소의 partial을 변형 번호와 설정으로 묶는다', () => {
    const partial = { export_2_mp3: '/tmp/out/b.mp3', export_1_mp3: '/tmp/out/a.mp3', export_1_ass: '/tmp/out/a.ass' }
    const variants = [{ key: 0, gender: null }, { key: 0, gender: 'f2m' as const }]
    for (const status of ['failed', 'cancelled'] as const) {
      const groups = outputGroups(snapshot({ status, kind: 'export', partial }), variants)
      expect(groups.map((group) => group.label)).toEqual(['원키', '여→남 -5'])
      expect(groups.map((group) => group.paths.length)).toEqual([2, 1])
    }
  })
  it('만들기와 내보내기 모두 끝난 뒤 진행 메시지를 숨긴다', () => {
    for (const kind of ['make', 'export'] as const) {
      expect(progressMessage(snapshot({ kind, status: 'running', message: '처리 중' }))).toBe('처리 중')
      for (const status of ['done', 'failed', 'cancelled'] as const) {
        expect(progressMessage(snapshot({ kind, status, message: '이전 진행 메시지' }))).toBeNull()
      }
    }
    expect(revealLabel('darwin')).toBe('Finder에서 보기')
    expect(revealLabel('win32')).toBe('탐색기에서 보기')
  })
})
